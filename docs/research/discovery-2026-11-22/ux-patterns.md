# Agent IDE UX patterns: competitive research

Date: 2026-11-22. Discovery wave, task "competitive UX". Research input for the roadmap; nothing here is decided.

Scope: how the leading agent apps present ten topics, which patterns to copy, which to avoid, and what that means for Dardanus's true-black, calm UI ([ui-v2.md](../../design/ui-v2.md)) on the structured transport ([chat-structured.md](../../design/chat-structured.md)). Hard constraints (brief §3 as amended) win over any pattern here.

Relation to the sibling reports in this folder: [bugs-reported.md](bugs-reported.md) has the root causes of the user's eight complaints, [cli-features.md](cli-features.md) the CLI and control-protocol inventory, [orchestration.md](orchestration.md) the running-work data model, [profiles.md](profiles.md) the per-chat account design, [ux-audit.md](ux-audit.md) the screen-by-screen audit and its proposals (its §8 benchmark table defers the competitors to this report). This report supplies the competitor evidence, confirms or refines those proposals, and adds patterns they do not cover.

Sources and confidence:
- **docs:** official Claude Code docs, cached snapshot 2026-11-22, `%LOCALAPPDATA%\Dardanus-dev\research\docs-2026-11-22\pages\<page>.md` (public at `https://code.claude.com/docs/en/<page>`). Read directly.
- **[W#]:** web pages listed in §15, fetched 2026-11-22. *(f)* = page fetched and read; *(s)* = known only from search-result summaries.
- **(k):** own knowledge, not re-verified today.
- **Repo:** `path:line` at `main` 52227dd (code unchanged since 6ddf7e7).

Apps: Claude desktop Code tab (`docs:desktop`), Claude Code TUI (`docs:interactive-mode`, `agent-view`, `sub-agents`, `workflows`), the Claude Code VS Code extension (`docs:vs-code`; it hosts the same CLI through the SDK, so it is the closest analogue to Dardanus), OpenAI Codex (now part of the ChatGPT desktop app; its docs moved from developers.openai.com/codex to learn.chatgpt.com), Cursor 3 Agents Window, Windsurf (renamed Devin Desktop; Cascade is now its legacy agent), Zed agent panel, Conductor, Kimi Code Desktop, Warp, VS Code Copilot agents (Agents window, sessions list), JetBrains Junie.

## 0. Top recommendations

| # | Recommendation | Answers | § |
|---|---|---|---|
| 1 | A turn status line docked above the composer (verb · elapsed · ↓ tokens · Esc), outside the message list, alive from send to result | indicator lost after approval; tokens while thinking | 5 |
| 2 | One model chip "Opus 5.5 · Medium" built from the CLI's `initialize.models`, with an effort row and an Ultracode switch, changed live | Fable, effort, ultracode | 4 |
| 3 | Auto in the mode menu; Bypass as a per-chat opt-in for Dardanus worktree chats, disabled with a reason until then | bypass | 3 |
| 4 | Permission options name the exact rule and where it is kept, say when the CLI offered only a one-time or session grant, and link to a rules view | "allow forever" | 3 |
| 5 | Sidebar: indent guide, weight contrast, state glyph column, counts on collapsed projects, a "Needs you" group, Group by Project / State / Recent | hierarchy | 1 |
| 6 | Running work in two levels: an activity line at the composer (counts) and an Activity tab (tree with Stop, Output, Run in background) | commands, agents, workflows | 2 |
| 7 | "Loaded in this chat" popover (MCP, skills, agents, plugins, errors) and an Extensions library that drives the CLI's own `plugin` and `mcp` commands | skills, MCP, library | 9 |
| 8 | Every path is a link to a typed preview (code, Markdown, images, PDF, CSV, HTML; later Office, media, 3D) with Open in / Show in Explorer / Attach | previews, IDE | 7 |
| 9 | Account chip in every composer; a chat keeps its account, "Continue in another account…" forks it | per-chat accounts | 10 |
| 10 | A browser tab per chat: per-account profiles, visible agent control, site approvals, element picker, opt-in cookie import with provenance; Anthropic and OpenAI domains blocked | built-in browser | 8 |

## 1. Projects and chats in the sidebar

**Observed**
- **Claude desktop:** by default sessions are grouped by the folder they run in. A hover icon on a group heading opens "Group and sort"; archived sessions sit under "View all" › Archived. A task Claude suggests and the user starts is listed under the session that suggested it (a nested child). Rename by clicking the title in the title bar (`docs:desktop` "Organize and find sessions", "Start a task that Claude suggests", "Follow a session that Dispatch started").
- **Claude Code TUI agent view:** sessions grouped by state, in this order: Pinned, Ready for review, Needs input, Working, Completed; optional grouping by directory. Each row has a state icon whose shape and colour both carry meaning, the name, a one-line summary, the age and a PR label (`docs:agent-view` "Monitor sessions", "Read session state").
- **Claude Code VS Code extension:** named, collapsible session groups. Filters: an "Active" toggle (needs input, working, unread) and status checks Needs input / Working / Completed / Open / Closed. A tab's dot is blue while a permission request is pending and orange when the chat finished while hidden (`docs:vs-code` "Organize sessions into groups", "Filter the sessions list", "Run multiple conversations").
- **Zed:** a Threads Sidebar grouped by project; Thread History lists all threads chronologically; Ctrl+Tab cycles recent threads; archive on hover [W16 f].
- **VS Code Agents window:** sessions across workspaces, grouped by workspace by default; quick chats without a project go into a "Chats" group; pins and custom groups; a state filter for active vs "Done"; "Mark as Done"; inbox triage moves a session to "Acknowledged" until new activity; each row shows status, harness and file changes; badges in the title bar and on the app icon [W17 f].
- **Codex (ChatGPT app):** Pinned, Projects and Recents sections; chats live under their project; "Archive chats" per project; a filter beside the Threads label switches to a Chronological view [W2 f, W10 s].
- **Kimi Code Desktop:** sessions by workspace; drop a folder on the sidebar to add a workspace [W21 f].
- **Cursor 3:** a fixed left column of repos and agents (local, worktree, cloud, SSH) that can be grouped by status (Draft, Running, Needs attention, Done, per a forum report) and filtered to working agents; worktree and cloud rows show org/repo to tell them apart [W13 f, W15 s].
- **Conductor:** repositories, each with workspaces (one branch and worktree per workspace); a History pane restores archived workspaces [W22 f].

**Avoid**
- Chats that leave their project: Codex threads started in worktrees showed only in the Chronological view (bug report) [W10 s].
- Status by colour alone: the VS Code extension's blue and orange tab dots break ui-v2 §3 ("never hue alone").
- Layout churn: Cursor users push back on frequent sidebar and layout changes [W15 s].

**Dardanus today:** chat titles start 2 px left of their project's name, in the same 13 px `text-body`, with no guide (`apps/desktop/src/lib/components/ChatRow.svelte:16,22`; `ProjectRow.svelte:95-124`); each chat row ends in two unlabeled dots (`ChatRow.svelte:23-29`); a collapsed project shows nothing about its chats.

**Recommendations** (the layout details agree with bugs-reported.md §3 and ux-audit.md P0-6; the competitor evidence supports them)
1. **Tree (P0).** A 1 px white/8% guide from the folder icon's centre; chats indented 16 px past the project name, in 12.5 px `text-muted-foreground`; the selected chat `text-foreground` with a 2 px left bar. Project names 13 px, weight 500, chevron always visible. The state glyph sits in a fixed column left of the title. Persist the expanded set.
2. **Aggregates (P0).** A collapsed project shows counts with icons ("◌ 2", "! 1") and a tooltip ("2 working, 1 needs you"). Every competitor shows per-session state; only agent view and Cursor aggregate it, and they do it by grouping. Counts are the calm equivalent.
3. **"Needs you" group (P1)** at the top while any chat waits (agent view's Needs input, Cursor's Needs attention, VS Code's Active filter). It is the Inbox, placed in the list.
4. **Group control (P1)** on the Projects header, shown on hover (Desktop's Group and sort): Project (default) | State | Recent. Recent is the chronological escape hatch that Codex and Zed both keep.
5. **Unread result (P1).** A chat that finished while not visible keeps a "•" in the state column and its title at full brightness until opened (VS Code's orange dot, Warp's attention badge, agent view's "Ready for review"), with a text tooltip.
6. **Worktree and child chats (P2).** Worktree chats stay under their project with a branch glyph; continued or forked chats nest under their parent with an elbow (Desktop nests started tasks), as profiles.md §0.6 proposes.

## 2. Running work: commands, shells, subagents, workflows, plans, schedules

**Observed**
- **Claude desktop:** a Background tasks pane lists subagents, background shell commands and dynamic workflows; clicking an entry shows its output in a subagent pane or stops it. A session details panel shows where the session runs, what it changed, what it is running and its context usage (`docs:desktop` "Watch background tasks", "See session details"). Workflow approval card: the workflow name, its phase list and a token-usage caution, with Once / Always / Deny; the progress view opens in Background tasks (`docs:workflows` "Approve the plan before it runs").
- **TUI:** a subagent panel below the prompt shows a tree with a "(+N)" count of descendants. A successful row disappears and the footer shows `/tasks to see subagents` for 30 s; failed or stopped rows stay 30 s (`docs:sub-agents` "Finished subagents in the panel"). `/workflows` opens a progress view: phases with agent counts, drill into an agent (prompt, recent tool calls with their state, result, its own task list), keys p pause, x stop, r restart, s save (`docs:workflows` "Watch the run"). A footer counter `← 2 agents` counts background sessions waiting on the user (`docs:agent-view`).
- **VS Code extension:** an agent count ("2 agents") at the bottom of the prompt box, with a dot showing whether any subagent works or waits for permission. Clicking it opens the agent map: a tree under the main agent, each node with status, elapsed time and token count; a node shows its prompt and tool calls, opens a read-only transcript, or stops it. Background shells and monitors are listed below with their latest output. "Run in background" appears under a tool call after about 2 s, or as soon as Claude waits for a subagent (`docs:vs-code` "Agent map", "Run work in the background").
- **Kimi Code Desktop:** a background-task work bar above the composer; a task panel that shows running jobs with live output; an Agent / Subagent panel [W21 f].
- **Warp:** each tab carries a status icon, and child agents of an orchestrated run sit in an "orchestration pill bar" above the agent header and raise no toasts [W18 f]; an Agent Management Panel lists local and cloud agents with Working and Blocked states [W18 s].
- **Codex:** a summary pane tracks the agent's plans, sources and artifacts [W9 f].
- **VS Code sessions:** a session stays "in progress" while any of its chats works; a "Changes" pill in the session header [W17 f].
- **Cursor 3:** an Await tool lets agents wait for background shells or subagents; plans open in "Plan tabs" with save, copy and Markdown export [W13 f].

**Facts that shape the UI** (details in orchestration.md §2)
- In 2.1.330, with nothing configured, every subagent the main conversation spawns (except `web-fetch`) starts in the background: the Agent call returns at once and the result arrives later as a task notification; in `-p` Claude may still choose to wait. Background subagents raise their permission prompts in the main session, naming the subagent (`docs:sub-agents` "Which subagents run in the background", "Tools, permissions, and results of background subagents").
- The Task tools (TaskCreate, TaskUpdate; TodoWrite only with `CLAUDE_CODE_ENABLE_TASKS=0`) are off by default on Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable (`docs:tools-reference` "Task tool availability"; amendments CLM-52). The user's real init had none of them (cli-features.md §8).

**Avoid**
- Deriving "running" from the tool call's phase: a backgrounded Agent call ends at once, so its block reads finished while the agent still works.
- Counting live subagents from start/stop pairs (brief §8.5), and a "finished" toast while background work still runs (amendments CLM-52).
- Rows that vanish on success. It suits a terminal; in a window the user loses the result. Keep an "Earlier in this session" section.

**Dardanus today:** the runtime emits `backgroundTasksChanged` (`crates/dardanus-adapter-claude/src/stream.rs:562`) but no UI reads it (it appears only in `apps/desktop/src/lib/ipc/bindings.ts:384`); `tool_progress` and `system/task_*` are dropped as known-quiet (`stream.rs:262-285`); the todo card follows TodoWrite only (`docs/design/chat-structured.md:52`); the title-bar "N running" chip is planned but not built (`docs/design/ui-v2.md:132`).

**Recommendations** (orchestration.md §7 has the data model and the Activity tab layout; these are the competitor-backed rules)
1. **Two levels (P0).** A compact line at the composer and a detailed tree in the Activity tab. Every app that does this well splits it the same way (VS Code count and agent map, the TUI panel and `/tasks`, Kimi's work bar and task panel, Desktop's session card and Background tasks pane).
   - The line shows counts, not a feed: "◌ 2 agents · 1 shell · workflow audit 2/4". One line by default; it expands to orchestration.md's three rows on click. Amber only when something waits for the user.
2. **Per-item controls (P0), on click only:** Stop (`stop_task`), Output, Open transcript, and "Run in background" on a foreground Bash or Agent call after 2 s (`background_tasks {tool_use_id}`). These are control requests on the session's stdin, so constraint 4 holds.
3. **Finished items (P1)** move to "Earlier in this session" with their summary and token count, never disappear; failed ones keep the error text.
4. **Workflow card (P1):** name, phases, a token caution; Once / Always / Deny. Always only for saved or bundled workflows, worded "for <name> in this project", as the CLI scopes it. With ultracode on, the caution also says that one request can run several workflows and that the subagent limit is lifted (`docs:workflows` "Let Claude decide with ultracode").
5. **Plan tab (P1).** The latest ExitPlanMode plan as a document. The VS Code extension opens the plan as Markdown with inline comments; Cursor gives plans their own tabs. The checklist comes from TaskCreate / TaskUpdate / TodoWrite. Hide the tab while both are empty (ui-v2 R1: no teasing). Whether to opt in to the Task tools on new models is a lead decision (context cost; Appendix B for the env variable).
6. **Scheduled wakeups (P2):** `/loop` and CronCreate items as rows with their next run time, display only; Dardanus never schedules (constraint 4).
7. **App-wide (P1):** the title-bar "N running" chip from the same data, with a popover per chat.

## 3. Permission prompts, always-allow scopes, auto and bypass

**Observed**
- **TUI prompt:** what Claude wants to do, the command, "This command requires approval", then Yes / "Yes, and don't ask again for: `npm test *`" / "Yes, and switch to auto mode" / No. Tab adds a comment to Yes or No; Esc declines. A "don't ask again" for Bash and WebFetch is saved for the repository; a file-edit approval lasts until the session ends. An option is offered only when the prompt can show everything it would allow, so some prompts offer only the one-time approval (`docs:permissions` "Permission system").
- **TUI mode indicator:** `⏸ manual mode on`, `⏵⏵ accept edits on`, `⏸ plan mode on`, `⏵⏵ auto mode on`, `⏵⏵ bypass permissions on` (`docs:permission-modes` "Switch permission modes").
- **Claude desktop:** a mode selector in the row under the prompt box offers Manual, Accept edits, Plan, Auto (when available) and Bypass permissions. Bypass appears only after "Allow bypass permissions mode" in Settings on Pro, Max and Ultra; on Team and Enterprise, policy decides. The picked mode is remembered per folder; Plan applies to that session only (`docs:desktop` "Choose a permission mode").
- **VS Code extension:** Manual / Edit automatically / Plan / Auto / Bypass permissions; Bypass needs the "Allow dangerously skip permissions" toggle in the extension settings. Customize › Permissions lists the rules grouped Allow / Ask / Deny; rules in user, project and local files can be edited, rules from managed settings and session-only approvals are read-only (`docs:permission-modes`, `docs:vs-code` "Use the prompt box").
- **VS Code Copilot:** levels Manual permissions / Assisted permissions / Allow all, plus an Autopilot mode. Tool prompt: Allow Once / In this Session / Always Allow / Skip. The scope depends on the action: the exact command or a suggested prefix, the shown host, or the file (or folder when offered). When a rule cannot be built safely, only Allow Once and Skip appear. "Chat: Manage Tool Approval" lists saved approvals [W17 f].
- **Codex:** "Ask for approval" (recommended start), "Approve for me" (a reviewer agent decides; its items show Reviewing, Approved, Denied, Aborted or Timed out, with a risk level), "Full access". The selector sits under the composer [W3 f, W8 f].
- **Cursor:** Auto-review (default: sandbox plus a classifier, "not a security boundary"), Allowlist, Run Everything [W14 f].
- **Zed:** Allow once / Deny once / "Always for <tool>" / "Always for <pattern>"; the pattern option appears only when a safe pattern can be extracted, and MCP tools get the tool-level option only. Hard-coded rules still block `rm -rf` of the root, home, current and parent directories [W16 f].
- **Junie:** on an executed action: "Allow this command", "Allow similar commands" (a generated regex), "Allow all <type> commands", "Allowlist"; a Brave mode checkbox, which the docs advise against [W19 f].
- **Windsurf / Devin Desktop:** auto-execution levels Disabled / Allowlist Only / Auto / Turbo, prefix allow and deny lists, and an admin cap on the level [W20 s].
- **Kimi:** Always Ask / Ask When Needed / Never Ask [W21 f].
- **Claude desktop browser:** a site card with Allow once / Always allow / Deny; saved approvals can be revoked in Settings (`docs:desktop` "Approve Claude's actions on a site").

**Avoid**
- An "Always" whose rule and scope are not shown. The real card read "Always allow … (this session)", so the user expected "forever" (bugs-reported.md §2).
- A mode label that differs from the live mode (amendments SET-62, CLN-119).
- Modes that silently do something else: Cursor's sandboxed allowlist was ignored (staff confirmed) [W15 s]; Codex users report "full access" still asking [W8 s]. Either destroys trust in every label.
- Approve-all, or answering from a toast (brief §8.4 forbids both).

**Dardanus today:** only default / acceptEdits / plan; the bypass flags are refused (`docs/design/chat-structured.md:12,14`; `OptionChips.svelte:2-4`); no Auto. The card names the scope ("This session", "This project, for me", …; `apps/desktop/src/lib/i18n/en.ts:319-322`) but labels a session grant "Always allow".

**Recommendations**
1. **Auto (P0).** Offer Auto when the model has `supportsAutoMode` and no setting disables it: the CLI's own classifier, and its starting mode since 2.1.283 (`docs:permission-modes`). Hint: "A classifier approves routine actions; risky ones still ask." When unavailable, show a disabled row with the reason (model or policy), the way the CLI greys out Fable rows. Show the classifier-charges notice, which stream-json sends as a system warning (`docs:auto-mode-classifier-billing`).
2. **Bypass (P1, constrained).** Use the Desktop pattern of a setting plus a mode, narrowed to constraint 7 (procedure in cli-features.md §4):
   - shown in the menu, disabled with its reason, until the chat runs in a Dardanus worktree and policy allows bypass;
   - a per-chat confirmation states what changes (amendments SET-58/59, CLM-17);
   - it applies at the next process start with `--allow-dangerously-skip-permissions`, then `set_permission_mode`;
   - the CLI's own bypass warning never appears in `-p`, so this dialog is the only confirmation the user gets.
   - **Colour, a lead decision.** ux-audit.md P0-3 and cli-features.md §4 propose red, but ui-v2 §3 reserves red for errors. Codex marks full access with an elevated-risk badge; Desktop and VS Code just name the mode. Either amend §3 to "red = error or danger", or use a shield-off icon plus the word "Bypass" on the chip, the sidebar row and the title bar.
3. **Honest grants (P0).** Each answer line names the rule and its scope, in CLI words: "Allow `npm test *` in this chat (until Claude Code restarts)" for a `session` grant, which the 15-minute idle exit and every resume drop (cli-features.md §5); "Always allow `npm test *` · this project, for me (`.claude/settings.local.json`)". When the CLI offered no persistent option, a muted line says so: "Claude Code offers only a one-time or chat-long approval for this action." For reads outside the folder, offer "Add this folder to the chat" (cli-features.md §5).
4. **Rules view (P1).** The VS Code extension's Customize › Permissions, read-only first (`list_permission_rules`). Whether Dardanus may write rules is a lead decision (ux-audit.md §9.3).
5. **Keys (P1).** Digits pick options (Desktop: "1–9 select item in an open menu"), Enter takes the primary option unless `defaultToNo`, and only a focused card takes keys.
6. **Live mode (P0).** The chip always shows the mode the CLI reports (`system/status`, init), never only the requested one.

## 4. Model, effort, ultracode and mode pickers

**Observed**
- **Claude desktop:** the row under the prompt box holds the environment, project folder, Worktree, mode and model controls; effort levels sit inside the model picker under "Effort"; a usage ring. Shortcuts: Ctrl+Shift+M mode menu, Ctrl+Shift+I model menu, Ctrl+Shift+E effort menu, 1–9 to pick (`docs:desktop` "Keyboard shortcuts").
- **VS Code extension:** the model button shows the level and "· Ultracode". The picker has an Effort row and, when workflows are on and the model supports it, an Ultracode switch. Levels other than `max` are saved per model; `max` is session-only. A Thinking switch appears only on models where thinking can be turned off (`docs:vs-code` "Use the prompt box").
- **TUI:** `/model` with an effort slider; Enter saves the level as the default, `s` applies it to this session only. The Fable row says "Requires usage credits" when that applies; models the organisation cannot use stay in the list, greyed out with the reason (`docs:model-config` "Work with Fable", "Set the effort level").
- **Effort rules:** levels depend on the model (Fable and the 5.5 family: low to max with xhigh; Opus 4.6 and Sonnet 4.6: no xhigh). Fable 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5 default to medium. Ultracode is a setting, not a level; `--effort ultracode` means xhigh plus ultracode; it is unavailable when workflows are off or the model lacks xhigh (`docs:model-config` "Adjust effort level").
- **Codex:** its docs write model and effort as one "Model · Effort" pair ("GPT-6.2 Sol · Medium"); whether the in-app picker uses the same label was not confirmed. Separate Fast and Ultrafast speed modes [W7 f, W1 f].
- **Zed:** favourite models with a key to cycle them; a "No tools" label on models without tool calls; a warning icon by the selector for MCP problems [W16 f].
- **Kimi:** changing the model mid-session asks: start a new session, compact and continue, or continue directly [W21 f]. That makes the cache cost explicit; Claude Code shows a cache warning on `/model` too (`docs:interactive-mode` "When Claude Code sends what you queued").
- **Cursor 3:** disabled-but-selectable models no longer look "not allowed", and picking one enables it [W13 f].

**Avoid:** a hard-coded model list; effort levels the model does not accept; effort locked after the start; a control that does not say when its change applies.

**Dardanus today:** `MODELS = [null, 'opus', 'sonnet', 'haiku']` (`apps/desktop/src/lib/chat/composer.ts:142`); `modelName()` knows only those three families (`composer.ts:147-154`); effort only at chat start (`docs/design/chat-structured.md:180`); no ultracode; `initialize` is read for commands and apiKeySource only (`chat-structured.md:22`), although it returns `models: ModelInfo[]` with `displayName`, `description`, `supportedEffortLevels`, `supportsAutoMode` and `supportsFastMode` (`docs:agent-sdk__typescript` SDKControlInitializeResponse, ModelInfo).

**Recommendations** (the popover agrees with ux-audit.md P0-5; mechanics in bugs-reported.md §4-6)
1. **One chip, one popover (P0)**, like VS Code and Codex. The chip reads "Opus 5.5 · Medium" (· Ultracode when on).
   - Models from `initialize.models`, cached per profile so the home composer has them before a chat runs; the description in muted 11.5 px.
   - Effort as a segmented row with only that model's `supportedEffortLevels`; the model's default marked "(default)".
   - An Ultracode switch only when available.
2. **Live and explicit (P0).** Each change says when it applies: "From your next message." A model switch in a long chat adds one line: "The next reply re-reads the chat without the cache." `max` and Plan say "this chat only".
3. **Fable (P0).** Show the CLI's description and a "may use usage credits" note. Because `-p` never shows the consent prompt and bills credits without asking (`docs:model-config` "Fable and usage credits"), the first pick per chat or profile opens a Dardanus confirmation worded as information. Never an action that buys credits (amendments §3.4).
4. **Keywords (P1).** In a human-origin prompt, `ultracode` starts a workflow and `ultrathink` raises that turn's reasoning (`docs:workflows` "Where the keyword works"; `docs:model-config` "Use ultrathink"); the TUI and Desktop highlight both words. Dardanus: a subtle dotted underline and a tooltip ("Starts a workflow for this message; uses much more usage"), no rainbow.
5. **Keyboard (P1).** Desktop's Ctrl+Shift+M / I / E. Check them against the reserved chords first (brief §8.7); Ctrl+Shift+I opens devtools in debug builds.
6. **Later (P2).** A Fast toggle when `supportsFastMode`; Zed-style favourites when the list grows.

## 5. Working and thinking indicators

**Observed**
- **TUI:** `Deciphering… (10m 27s · ↓ 5.5k tokens)`. The count is a live estimate of what the current turn has output so far: text, tool calls, thinking and foreground subagents. The arrow points down while output arrives or tools run. The count resets each turn and on compaction, and stays hidden until output starts (`docs:costs` "Read the token count beside the spinner"). Spinner verbs and tips are configurable, and `prefersReducedMotion` calms the animation (`docs:settings-reference`).
- **Codex CLI:** a pulsing dot before a shimmering "Working", then the elapsed seconds and the interrupt key, as in "Working (12s • esc to interrupt)" [W26 s, (k)].
- **VS Code:** `chat.persistentProgress` (experimental, on by default) "keeps a progress indicator visible until an agent response finishes", with a verbosity setting (compact, verbose, conversation); `chat.agent.thinkingStyle` is collapsed or fixedScrolling (default) [W17 f]. VS Code met the same gap Dardanus has and made persistent progress the default.
- **VS Code extension:** thinking blocks show a label like "Thought for 12s" and stay empty when summaries are off (`docs:vs-code`). Desktop: transcript view modes Normal / Thinking / Verbose, cycled with Ctrl+O (`docs:desktop` "Switch view modes").
- **Zed:** the panel shows which tools the model is using while it streams; the token use of the active thread sits next to the profile selector [W16 f].
- **Stream data** (`docs:agent-sdk__typescript`):
  - `system/thinking_tokens` gives `estimated_tokens` and `estimated_tokens_delta` per thinking block, also for redacted thinking;
  - the final split is in `result.usage.output_tokens_details.thinking_tokens`;
  - `tool_progress` sends a heartbeat every 30 s with the elapsed seconds;
  - `session_state_changed` reports running, idle or requires_action.

**Avoid**
- Progress as a row that other rows can hide: `showsProgress()` counts any card as progress (`apps/desktop/src/lib/chat/view.ts:36-37`), so after "Allow once" nothing shows that work goes on (bugs-reported.md §7).
- One number that mixes context size with the turn's output; the docs separate the two (`docs:costs`).
- Busy motion (rotating verbs, rainbow text) against ui-v2's 150–200 ms calm motion.

**Dardanus today:** a "Working" row that shows seconds after 2 s (`apps/desktop/src/lib/components/chat/rows/TailRow.svelte:34-65`); no token count; thinking tokens dropped (`stream.rs:271`); Opus 5.5 sends empty thinking text (bugs-reported.md E1).

**Recommendations** (agree with ux-audit.md P0-1/P0-2)
1. **Fix now (P0):** answered and closed cards are not progress.
2. **Status line (P0)** between the list and the composer, outside the virtual list, from `userPrompt` to `turnCompleted` / `turnFailed`.
   - Content: `◌ Thinking · 14s · ↓ 2.3k` on the left, "Esc to interrupt" on the right (the composer's Stop button sends the same interrupt, `ChatComposer.svelte:46`).
   - Verbs: Thinking, Writing, "Running `cargo test`", "Waiting for you" (amber; click focuses the card), "Retrying 2 of 10", Compacting.
   - Style: 13 px `text-muted-foreground`; numbers `tabular-nums` in `text-faint`; the pulse follows reduced motion.
3. **Token figure (P0):**
   - the sum of the thinking estimates, the streamed text and tool input (about chars/4, shown with "~" until the message's usage arrives) and foreground subagent usage;
   - reset per turn and on compaction; hidden until the first output, as in the TUI.
4. **Thinking row (P0).** Live "Thinking · 8s · ~1.2k tokens", then "Thought for 8s · 1.2k tokens". With empty text the row does not expand, and a tooltip says the model kept its thinking hidden; the time and tokens are then the only signal, which is why the user asked for them.
5. **Tool rows (P1).** Elapsed time on running tools, kept alive by the heartbeat; "Waiting for approval" (amber, no spinner) while a card for the same `toolUseId` is open.
6. **Detail level (P2).** Desktop's Normal / Thinking / Verbose transcript modes on Ctrl+O; VS Code's "Focus view" is the same idea.

## 6. Diffs and review of agent changes

**Observed**
- **Claude desktop:** the `+12 -1` counts in the Changes card open the diff view. Hover a line and click + to comment; Enter adds the comment, Ctrl+Enter submits them all, and Claude answers with a new diff. `/code-review` posts a Code review card grouped by file, with "Walk through in Changes", "Fix this one" and "Apply fixes". PR status with Auto-fix and Merge when ready (`docs:desktop` "Review changes with diff view", "Review your code").
- **TUI `/diff` panel** (`docs:interactive-mode` "Review changes with /diff"):
  - changed files with +/− counts, refreshed on every edit or shell command;
  - `ask` attaches a file's diff to the next prompt;
  - a `source` picker with one view per prompt (T1, T2, …) and Current;
  - Ctrl+X B cycles this session's changes / uncommitted / since the branch left the default branch;
  - test and generated files folded away;
  - turn views come from file edits only, so shell-made changes appear only under Current.
- **Codex review pane:**
  - views Unstaged (default), Staged, Commit, Branch and Last turn;
  - stage, unstage or revert the whole diff, a file or a hunk;
  - hover + to comment on a line, then send a follow-up message;
  - `/review` findings appear as inline comments, optionally in a detached review chat [W4 f].
- **VS Code Agents window:** Changes with Branch / Uncommitted / Session / Last Turn; select a range to give feedback [W17 f].
- **Zed:** an accordion of edited files above the message editor; "Review Changes" opens a multibuffer with keep or reject per hunk or for everything; "follow the agent" [W16 f].
- **Conductor:** a Diff Viewer (Cmd+Shift+D) whose inline comments become composer attachments; a Checks tab with git status, CI, deployments, comments and todos [W22 f].
- **Junie:** a Done panel lists changed files with per-file revert, then accept or reject; "roll everything back" [W19 f].
- **VS Code extension checkpoints:** hover a message for "Fork conversation from here", "Rewind code to here", or both; `/fork` (`docs:vs-code` "Rewind with checkpoints").
- **Cursor 3:** the Agents Window reviews whole files (stage, unstage, revert) through Review and a diff tab; per-change Approve / Undo exists only in the Editor window, and users complain [W15 s].

**Avoid:** losing per-change undo in the agent-first view (Cursor); diffs built from tool edits only, which miss shell and formatter changes; review comments sent without the user seeing the compiled message (brief §8.1 requires that they see it).

**Dardanus today:** the Changes tab groups Edit/Write tool diffs per file (`apps/desktop/src/lib/components/chat/ChatPanel.svelte:39-54`); no git view, no per-turn filter, no comments, no revert.

**Recommendations**
1. **Source switch (P1):** "This chat" (tool edits, one view per prompt labelled with its first words, not T1) | Uncommitted | Branch, the last two through git. This is the union of the TUI, Codex and VS Code views.
2. **Turn summary (P1).** At the end of a turn that changed files: "3 files changed +42 −7 · Review" (Zed's accordion, Desktop's Changes card).
3. **Line comments (P1):** + in the gutter, comments gather as chips in the composer, the user sends one message (Conductor, Desktop).
4. **Revert (P2)** per hunk and per file for uncommitted changes, with a confirmation; checkpoint rewind through `rewind_files` once file checkpointing in `-p` is verified.
5. **Look:**
   - unified by default, with a split toggle; Geist Mono 12.5 px;
   - added and removed lines tinted green and red at about 10%; the +/− gutter signs carry the meaning, so the tint is not the only cue.
6. **Review card (P2).** `/code-review` findings grouped by file; "Walk through" opens Changes at the finding; "Fix this one" puts a prompt in the composer for the user to send.

## 7. File previews and the editor

**Observed**
- **Claude desktop** (`docs:desktop` "Open and edit files", "Open files in other apps"):
  - clicking a path in the chat opens it; HTML, PDF and video paths open in the Browser pane;
  - the file pane edits files in the working directory, with autosave on by default, Save / Cancel when it is off, and Override / Discard when the file changed on disk; `.mcp.json` and `.claude/settings.json` are view-only;
  - right-clicking a path: Attach as context, "Open in" an installed editor (VS Code, Cursor, Zed), Show in Explorer, Copy absolute or relative path or file name.
- **Kimi Code Desktop:** a File Tree (left or right, Ctrl+Shift+E) and a File Preview for Markdown, JSON, HTML, PDF, CSV, images (with gallery navigation), code and text; local HTML opens in the built-in browser; a region, row or column of a Markdown table can be copied [W21 f].
- **Codex:** files open in the sidebar with "rich previews for PDFs, spreadsheets, slides, and docs"; the summary pane collects generated artifacts [W9 f].
- **Zed:** "follow the agent" jumps the editor to each file the agent touches [W16 f]. **Cursor:** Cmd+P and Cmd+Shift+F search files inside the Agents Window [W12 f].
- **3D:** no mainstream agent app previews 3D models. Agent-adjacent tools built on Tauri or Electron (OpenSCAD Studio, Forgent3D) use three.js viewers [W25 s]. That is an open niche.

**Avoid:** rendering untrusted HTML or SVG in the app's own origin; editing files that change what runs (in Dardanus, `.claude/**` and `.mcp.json` change the trust fingerprint, `docs/design/chat-structured.md:27-33`).

**Recommendations**
1. **Paths are links (P1).** Tool-row targets and code spans that resolve to files in the project. A click opens the Preview tab; the context menu has Desktop's four items (Attach as context inserts `@path`).
2. **Typed preview (phased):**
   - P1: code and text read-only (CodeMirror 6, MIT; check against the licence list), Markdown through the chat renderer, images (PNG, JPEG, GIF, WebP; SVG only as `<img>`), a JSON tree, CSV and TSV tables;
   - P1: PDF (pdf.js, Apache-2.0); HTML in an isolated webview with scripts off and a "Run scripts" toggle (Desktop shows a notice for previews without scripts);
   - P2: audio and video, notebooks (read-only), Office documents;
   - P2: 3D with three.js (MIT): glTF/GLB, OBJ, STL, PLY, FBX; orbit, wireframe, bounds and a size cap. Nothing in the market to copy, so keep it small.
3. **Editor (P2).** Editing with an explicit Save (autosave off by default in a cockpit); a "changed on disk" bar with Reload / Keep mine / Compare; edits to trust-relevant files say that the next start asks for trust again.
4. **Follow the agent (P2)**, Zed-style: the preview follows the files the agent reads or edits.
5. **Isolation.** Every preview is local: its own protocol, a strict CSP, no network.

## 8. Browser for agents

**Observed**
- **Claude desktop Browser pane** (`docs:desktop` "Preview your app", "Browse external sites"):
  - tabbed; a clean profile, separate from the user's browser, where sign-in works (OAuth pop-ups included);
  - the ⋮ menu has "Keep cookies" (keep them after quit) and "Clear browsing data"; a Dev servers menu starts and stops servers from `.claude/launch.json`;
  - Ctrl+Shift+S selects an element; Claude takes screenshots, inspects the DOM, clicks and fills forms;
  - outside Auto and Bypass, a card asks before Claude uses an external site (Allow once / Always allow / Deny, revocable in Settings);
  - Claude never buys, creates accounts or solves CAPTCHAs without the user; the Chrome extension exists for logged-in work.
- **ChatGPT / Codex app browser** [W5 f]:
  - its own profile, sharing no tabs or sessions with the user's browser; sign in inside it when a task needs an account;
  - Settings › Browser has "Clear browsing data", and "Agent permissions" with defaults for browsing, downloads and uploads plus per-site exceptions;
  - Annotate and Adjust controls; split and full views; `@Browser`;
  - confirmation before sensitive actions; full CDP access only with a per-site approval; importing from other browsers only through the OS's own profile import.
- **Cursor 3:** browser tools with a screenshot fallback; Design Mode selects an area or element and adds it to the chat [W13 f].
- **VS Code Agents window:** a Browser view; tabs belong to the session that opened them [W17 f].
- **Kimi Code Desktop:** a browser in the right panel with tabs per session, browser tool calls in the transcript, live browsing activity, "Open in default browser", agent control that can be paused, download handling, and subagents that drive the browser with the user's permission [W21 f].
- **ChatGPT Atlas (now retired):** imported from Chrome by component (Passwords, Bookmarks, Extensions, History, later Site Data with cookies) without changing Chrome; components could be imported again later [W23 s].
- **Playwright MCP:** three profile modes: a persistent profile (default), an isolated profile seeded from a `--storage-state` file, or an extension attached to the user's running browser [W24 s].

**Avoid:** an agent in the user's main browser profile by default; one cookie jar shared by all accounts; imported sessions with no source or expiry; importing every domain (bank, mail, vendor accounts) without asking; no visible sign that the agent is driving.

**Constraints:** no Dardanus webview loads an Anthropic or OpenAI sign-in page, and Dardanus never calls their endpoints (constraints 2 and 12, `docs/brief.md:87-90,101`). So the built-in browser blocks the Anthropic and OpenAI domains (claude.ai, anthropic.com, chatgpt.com, openai.com and their sign-in hosts) and offers to open them in the system browser after showing the URL; their cookies are session credentials and are never imported, stored or proxied. A site approval comes only from a click in the window, never from a bridge endpoint (constraint 11, `docs/brief.md:100`). Browser profiles follow accounts as identities (constraint 5).

**Recommendations**
1. **Browser tab per chat (P1)** in the right panel or a centre tab (ux-audit.md §7), with a pop-out window; tabs belong to the chat (VS Code, Kimi).
2. **Visible control (P1):**
   - while the agent drives, a soft white inset outline and a header chip "Agent is browsing · Pause";
   - every agent action is a tool row in the chat;
   - "Take over" pauses the agent's browser tools until the user resumes (Kimi).
3. **Profiles (P1).** One browser profile per Dardanus account plus a "Clean" one. "Keep cookies after quit" per profile, off by default (Desktop); "Clear browsing data".
4. **Cookie import (P2, spike first):**
   - **Flow:**
     - pick a source browser and its profile;
     - pick domains from a searchable list where nothing is checked; vendor domains appear disabled with the reason;
     - pick the retention: "Keep until I clear" or "Until Dardanus quits";
     - then import.
   - **After import:** each domain shows where it came from ("from Edge · Default · 22 Nov"). "Re-import" lists the added, updated and removed domains before it applies anything.
   - **Feasibility:** Firefox keeps cookies in `cookies.sqlite`. Chrome on Windows has used app-bound encryption since Chrome 127 (k), so a cookie import may need the browser's own export, or prove impossible. Spike it.
5. **Site approvals (P1).** The first agent action on a new site raises a card: Allow once / Always allow (this account) / Deny. Approvals are listed and revoked in Settings › Browser. Purchases, account creation, uploads and CAPTCHAs always ask (Desktop, Codex).
6. **Element picker (P2):** Ctrl+Shift+S selects an element and adds a composer chip with the selector, its text and a crop, for the user to send (Desktop, Cursor Design Mode, Codex Annotate).

## 9. Extensions: MCP servers, skills, plugins

**Observed**
- **TUI `/plugin`** (`docs:plugins__install`):
  - tabs Discover, Installed, Marketplaces and Errors;
  - a details pane with "Will install" (commands, agents, skills, hooks, MCP and LSP servers), "Last updated" and "Context cost" (Every turn / When invoked);
  - scopes: for you (user), for all collaborators on this repository (project), for you in this repo only (local);
  - Installed: enable, disable, update, uninstall, Configure; a "Not used recently" header; Managed plugins are read-only;
  - the install summary says "active now", "needs setup", "reload needed" (with a prompt-cache warning) or "load failed".
- **Skills:** `/skills` sets each skill to on, name-only, user-only or off; plugin skills are locked (`docs:skills` "Override skill visibility from settings"; `docs:vs-code`).
- **Claude desktop:** "Customize" (or "Plugins") in the sidebar for connectors, skills and plugins; the + menu next to the prompt has Add connectors, Add plugins and Slash commands; a connector directory (`docs:desktop` "Extend Claude Code").
- **VS Code extension Customize section** (`docs:vs-code` "Use the prompt box", "Plugins that draw in the panel"):
  - MCP servers, commands, output styles, memory, instructions, permissions, plugins, Status and Sandbox;
  - hooks grouped by event, with managed and plugin hooks read-only;
  - a plugin that draws in the panel gets a provenance label ("From the token-chart plugin").
- **Codex:** one plugin directory shared with ChatGPT; plugins combine skills, app integrations and MCP servers; skills are mentioned with `$` [W6 f, W9 f].
- **Windsurf:** a Cascade plugin panel to manage and discover MCP servers and disable single tools [W20 s].
- **Junie:** MCP settings with a Status column; expanding a server lists its tools; at most 100 tools across servers [W19 f].
- **Zed:** agent profiles choose which built-in and MCP tools a thread may use; a warning icon by the model selector for MCP problems [W16 f].
- **Data:**
  - `system/init` lists `tools`, `mcp_servers` (name, status, source), `slash_commands`, `skills`, `agents`, `plugins`, `plugin_errors` and `output_style`;
  - control requests cover MCP status, reconnect and toggle, plugin and skill reloads, and the context breakdown (`docs:agent-sdk__typescript` SDKSystemMessage, Query object; cli-features.md §6).

**Avoid:** installs that hide what they run (hooks and servers run code); toggles that silently invalidate the prompt cache; tools piling up with no count.

**Dardanus today:** `vendorSessionStarted` keeps tools, slash commands, MCP servers (name, status) and plugins, but not skills, agents, plugin errors or the server source (`docs/design/chat-structured.md:41`); no UI lists any of them; the `/` menu shows commands only.

**Recommendations**
1. **"Loaded in this chat" (P1).** An extensions icon in the composer row; it shows a count only when something failed or needs sign-in, so it stays calm. The popover has these sections:
   - MCP servers: status icon and word (connected, failed, needs sign-in, disabled), source, tool count, Reconnect and "Disable for this chat" on click;
   - skills with visibility and a plugin badge; agents; plugins with their errors in full; hooks counted by event (read-only); the output style.
2. **`/` menu (P1)** with sections Commands, Skills and Workflows, each with a source badge (Desktop, VS Code).
3. **Library (P2):** Settings › Extensions, mirroring the CLI's `/plugin`.
   - Tabs Discover / Installed / Marketplaces / Errors.
   - Details show "Will install" and the context cost from `claude plugin details`; the scope picker uses the CLI's own words.
   - Installs run `claude plugin install <name>@<marketplace>` in the profile's environment on the user's click; managed plugins are read-only; a "Not used recently" group.
4. **MCP across scopes (P2)** through `claude mcp list` and `claude mcp add` on a click; never by reading `.claude.json` (constraint 2).
5. **Trust (P1).** An install that changes what a folder runs (a project-scope plugin, `.mcp.json`) says that the next start asks for trust again.
6. **Context (P2).** The Usage tab shows the `/context` categories (`get_context_usage`), like Desktop's Context card.

## 10. Accounts and per-chat accounts

**Observed**
- Claude desktop, Codex, Cursor, Zed and Kimi each sign in one account per app (Codex: OpenAI's help says account switching is not yet supported in Codex desktop [W11 s]; the others (k)).
- Codex users ask for "Project-Based Account Profiles" [W11 s].
- VS Code: Accounts › "Manage Extension Account Preferences" sets the account an extension uses per workspace and profile [W17 s]. It is the only per-context account choice found.
- ChatGPT web keeps up to two accounts signed in with switching [W11 s].
- Third-party Codex account switchers write the tool's auth files and proxy its traffic to rotate accounts [W11 s]. That is capacity pooling, against constraints 2 and 5, and the clearest anti-pattern in this area.

**Recommendations** (as in profiles.md §0 and ux-audit.md P0-7; nothing in the market contradicts them)
1. **Chip in every composer (P1):** initials on the profile colour plus the name; the menu shows sign-in state only, no usage figures (ux-audit.md §9.5); "Default for this project" as a checkbox.
2. **A chat keeps its account.** "Continue in another account…" forks it into a new linked chat (profiles.md §0.2-0.3, after S4). It never appears in or next to a limit or error message (constraint 5).
3. **Identity cues:** the account's initial in the row (hidden with one account), the chip and the header; never colour alone.
4. **Per-account state (P2).** The menu says "Browser data and connector sign-ins belong to this account."

## 11. Notifications and attention

**Observed:**
- Warp shows up to two toasts (auto-dismiss, hover pauses, click jumps to the agent) and a mailbox with All / Unread / Errors, with entries labelled Complete / Request / Error [W18 f].
- Desktop sends an OS notification when a session finishes while the user looks elsewhere (`docs:desktop`). Agent view notifies on needs input, finished and failed (`docs:agent-view`).
- VS Code badges the app icon with the number of sessions that need attention, and has a title-bar status indicator [W17 f].

**Recommendations:**
- The Inbox gets Unread and Needs you filters (P2).
- The taskbar badge shows the needs-you count (P2).
- Toasts name only the chat and the tool (brief §8.8).
- A "finished" toast only when no background task remains (amendments CLM-52).

## 12. Anti-patterns to keep out

| Anti-pattern | Seen in | Dardanus rule |
|---|---|---|
| Progress that other rows can hide | Dardanus (`view.ts:36-37`); fixed in VS Code with `chat.persistentProgress` | status line outside the list |
| "Always" without rule and scope | Dardanus card (bugs-reported.md §2) | name rule and destination; say when only "once" is offered |
| Mode labels that do not match behaviour | Cursor allowlist ignored, Codex "full access still asks" | show the live mode; never relabel |
| Agent-first window without per-change undo | Cursor 3 | hunk and file revert in Changes |
| Turn diffs from tool edits only | TUI turn views (documented), Dardanus Changes | add git views |
| Chats falling out of their project | Codex worktree threads | worktree chats stay in their project |
| Colour-only status | VS Code extension tab dots | glyph plus text, ui-v2 §3 |
| Account rotation for capacity | third-party Codex switchers | constraint 5; never |
| Agent browsing in the user's main profile | n/a (every major app isolates) | per-account profiles |
| Cookie import without domain choice or provenance | n/a | domain picker, provenance, vendor lockout |
| Teasing unwired features | the Phase 1 skeleton (ui-v2 R1) | hide until it works |
| Frequent layout churn | Cursor forum | keep the frame stable, add panes |

## 13. Data each recommendation needs

| UI element | Source (2.1.330) | Today |
|---|---|---|
| Live thinking tokens | `system/thinking_tokens` | dropped (`stream.rs:271`) |
| Output so far, real usage | `stream_event` `message_delta`, `result.usage.output_tokens_details` | not mapped (bugs-reported.md §8) |
| Tool elapsed, heartbeat, subagent retry | `tool_progress` | dropped (`stream.rs:264`) |
| Activity tree | `system/task_started/progress/updated/notification`, `background_tasks_changed` | task events dropped (`stream.rs:272-275`); the set is emitted (`stream.rs:562`) but unused |
| Running / waiting state | `system/session_state_changed` | dropped (`stream.rs:276`) |
| Model list, effort levels, Auto and Fast support | `initialize` → `models` | not read |
| Agents, skills, plugin errors, MCP source | `initialize` → `agents`; init `skills`, `agents`, `plugin_errors`, `mcp_servers[].source` | not kept |
| Rules view | `list_permission_rules` | not used |
| Context breakdown | `get_context_usage` | not used |
| Stop, background, output | `stop_task`, `background_tasks`, `get_task_output` | not used |
| Effort, ultracode live | `apply_flag_settings` | not used |

## 14. Not verified

- Cursor's status groups come from a forum report, not docs; the Agents Window docs page did not describe the sidebar.
- Windsurf is now Devin Desktop; Cascade's MCP panel and its auto-execution levels are known from search summaries only.
- The Codex CLI status text and spinner come from a third-party mirror of a commit plus own knowledge; Codex docs moved to learn.chatgpt.com, and several pages there did not describe the UI.
- Kimi's three permission modes are named in its changelog without their semantics.
- Atlas's cookie import is known from search summaries of its help and release notes; Atlas is retired.
- Chrome app-bound encryption and its effect on cookie import (k): needs a spike.
- That `initialize.models`, `apply_flag_settings {effortLevel, ultracode}`, `stop_task`, `background_tasks`, `get_context_usage` and `system/thinking_tokens` behave over raw stream-json as the SDK documents (cli-features.md §9).

## 15. Sources

Cached official docs (snapshot 2026-11-22; public at `https://code.claude.com/docs/en/<page>`): desktop, vs-code, interactive-mode, agent-view, sub-agents, workflows, costs, model-config, permission-modes, permissions, tools-reference, plugins__install, skills, settings-reference, auto-mode-classifier-billing, agent-sdk__typescript.

Web (2026-11-22; (f) fetched and read, (s) search summary only):
- [W1] Codex docs index, https://learn.chatgpt.com/docs/llms.txt (f)
- [W2] Codex "Projects and chats", https://learn.chatgpt.com/docs/projects.md (f)
- [W3] Codex "Permissions", https://learn.chatgpt.com/docs/permission-modes.md (f)
- [W4] Codex "Code review", https://learn.chatgpt.com/docs/code-review.md (f)
- [W5] ChatGPT/Codex "Browser", https://learn.chatgpt.com/docs/browser.md (f)
- [W6] Codex "Skills & Plugins", https://learn.chatgpt.com/docs/skills-and-plugins.md (f)
- [W7] Codex "Model selection", https://learn.chatgpt.com/docs/model-selection.md (f)
- [W8] Codex "Agent approvals & security", https://learn.chatgpt.com/docs/agent-approvals-security.md (f); forum https://community.openai.com/t/codex-vscode-extension-agent-full-access-always-asks-for-approval/1355908 (s)
- [W9] OpenAI, "Codex for (almost) everything", https://openai.com/index/codex-for-almost-everything/ (f)
- [W10] Codex troubleshooting, https://developers.openai.com/codex/app/troubleshooting (s); worktree threads bug, https://community.openai.com/t/codex-app-does-not-display-worktree-threads/1373261 (s)
- [W11] OpenAI Help, account switching, https://help.openai.com/en/articles/20001068-using-multiple-accounts-with-account-switching (s); request https://community.openai.com/t/project-based-account-profiles-in-codex-desktop/1405876 (s); switchers https://docs.rs/crate/codex-switch/0.1.21 (s)
- [W12] Cursor "Agents Window", https://cursor.com/docs/agent/agents-window (f)
- [W13] Cursor changelog 3.0, https://cursor.com/changelog/3-0 (f); 3.1, https://cursor.com/changelog/3-1 (f)
- [W14] Cursor "Run modes", https://cursor.com/docs/agent/run-modes (f)
- [W15] Cursor forum: review in the Agents Window https://forum.cursor.com/t/when-using-agents-window-should-approve-undo-diffs-be-visible-and-actionable-in-the-files-tab-and-other-questions/160526 (s); statuses https://forum.cursor.com/t/agent-window-statuses-broken/157310 (s); allowlist ignored https://forum.cursor.com/t/command-allowlist-is-silently-ignored-when-auto-run-in-sandbox-is-enabled/152136 (s); layout churn https://forum.cursor.com/t/please-stop-mucking-about-with-the-ui/149338 (s)
- [W16] Zed "Agent Panel", https://zed.dev/docs/ai/agent-panel (f); "Tool permissions", https://zed.dev/docs/ai/tool-permissions (f); "Agent profiles", https://zed.dev/docs/ai/agent-profiles (s)
- [W17] VS Code "Manage agent sessions", https://code.visualstudio.com/docs/agents/run/sessions/manage-sessions (f); "Agents window", https://code.visualstudio.com/docs/agents/run/agents-window (f); "Approvals", https://code.visualstudio.com/docs/agents/run/approvals (f); "AI settings reference", https://code.visualstudio.com/docs/agents/reference/ai-settings (f); Copilot setup (per-workspace account), https://code.visualstudio.com/docs/copilot/setup (s)
- [W18] Warp "Agent notifications", https://docs.warp.dev/agents/capabilities/agent-notifications (f); "Managing agents", https://docs.warp.dev/agents/using-agents/managing-agents (s)
- [W19] JetBrains Junie IDE plugin, https://junie.jetbrains.com/docs/junie-ide-plugin.html (f); Action Allowlist, https://junie.jetbrains.com/docs/action-allowlist.html (s)
- [W20] Windsurf/Devin Desktop terminal, https://docs.windsurf.com/windsurf/terminal (s); Cascade, https://docs.devin.ai/desktop/cascade (f); Wave 8 (MCP panel), https://devin.ai/blog/windsurf-wave-8-cascade-customization-features (s)
- [W21] Kimi Code Desktop "Interface and sessions", https://www.kimi.com/code/docs/en/kimi-code-desktop/interface-and-sessions.html (f); changelog, https://www.kimi.com/code/docs/en/kimi-code-desktop/changelog.html (f)
- [W22] Conductor "Workflow", https://www.conductor.build/docs/workflow (f); "Parallel agents", https://www.conductor.build/docs/core/parallel-agents (f)
- [W23] ChatGPT Atlas setup and release notes, https://help.openai.com/en/articles/12628461-setting-up-the-atlas-browser (s), https://help-lb.openai.com/en/articles/12591856-chatgpt-atlas-release-notes (s); retirement https://help.openai.com/en/articles/12628461-chatgpt-atlas-availability-and-discontinuation (s)
- [W24] Playwright MCP user profiles, https://playwright.dev/mcp/configuration/user-profile (s)
- [W25] OpenSCAD Studio (Tauri, three.js), https://raw.githubusercontent.com/zacharyfmarion/openscad-studio/main/CLAUDE.md (s); Forgent3D, https://awesome.ecosyste.ms/projects/github.com%2Fforgent3d%2Fforgent3d (s)
- [W26] Codex TUI spinner commit (third-party mirror), https://forge.lthn.ai/core/core-agent-ide/commit/20084facfe4755ef4100e4b0b4cc537e5d469b60 (s)
