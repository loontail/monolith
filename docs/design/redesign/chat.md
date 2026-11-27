# Redesign: chat

**After the quality round** (2026-11-27): what the code does differently on purpose is written into the sections. Lines that name Codex, another provider or the provider kit (PC) describe nothing that is built (plan R12, [ADR 0037](../../adr/0037-one-ai-provider-codex-postponed.md)): every chat runs on today's Claude adapter. Lines that name a migration or old data are void (R20, [ADR 0036](../../adr/0036-no-migrations-while-in-development.md)). "Open in terminal" and the automatic archive are void (R29, [ADR 0034](../../adr/0034-chats-stay-in-the-app-until-the-user-deletes-them.md)), and a card of the CLI's requests has no expiry (only an elicitation on the bridge's hook route keeps the bridge's hold).

Area: the chat view (header, transcript with every row, dock with composer, cards, queue, checklist), New chat's composer, the plan document, what a chat opens (links, files, diffs), the chat menu and its actions, refusals and dialogs of a chat.

Screens: `new`, `work`, `dec`, `limit`, `moved`; the transcript half of `changes`, `one`, `ctx*`; the place of the chip of `acc`; what a chat opens in `file`, `chd`, `webu`. Not drawn and designed here: question, plan and elicitation cards, plan document, checklist line, queue, opened work, live work, failures, records, pickers, `/` and `@` lists, blocked composer, chat menu.

Sources: the design reference (a folder outside the repository: `index.html`, `screens/`, `html/`, `mock.css`, `tokens.json`, `icons.json`) and the code of `main` at b6edab5 (after the rename). Paths are relative to `apps/desktop/src/lib/` unless they start with `crates/`, `scripts/`, `docs/` or `src-tauri/` (= `apps/desktop/src-tauri/src/`). Colours are token names of the reference. `DS` = `design-system.md`; its primitives are used by name and not described again. Sizes are CSS px at 1440 x 900. Text 13.5/20.25, weight 400, "bold" = 600, 12.5 in small buttons, nothing under 12. Line numbers are of b6edab5 and may move.

Aligned with the siblings that existed when this file was closed: `design-system.md`, `shell.md`, `agents-inbox.md`, `git.md`, `browser.md`, `context-tools.md`, `accounts-settings.md`, `files-editor.md`, `providers-codex.md`. Differences are listed in 7.3. `{agent}` in a string is the provider's short name ("Claude", "Codex"), `{account}` the account's name.

## 0. Decisions of this spec

| # | Decision | Why |
|---|---|---|
| H1 | A finished turn is: message, one line "Worked", answer, foot. Everything before the answer folds into the line. A text of 800 characters or more never folds | Drawn; a long text is content, not narration |
| H2 | A running turn keeps its texts and shows one line per stretch of work; the last stretch is live (spinner and words). It folds when the turn ended and the view is at the end | `dec`, `work` draw texts between lines; nothing may jump while it is read |
| H3 | Opened work is one bordered list with the rows of the agent's steps in `one` (time, word, target) | Closest drawn thing |
| H4 | Agents never nest in the transcript. "Started agents" and an agent's step open the Agents panel | Drawn |
| H5 | A card stands in place of the composer. Keys go through the keymap (Ctrl+Enter, Ctrl+Backspace, Ctrl+.). Esc never answers and never stops. Plain Enter and digits never approve | Drawn; today a bare Enter approves as soon as the card has the focus |
| H6 | 700 ms settle time after a card appears (DS: anything that runs something), and a card waits up to 4 s for a pause in typing before it takes the composer's place | Nobody approves a request he has not seen |
| H7 | "Always allow…" is a menu of scopes, saving for everyone asks once more. Deny takes an optional reason in the same row. "Deny and stop" and "View rules…" go | One row of buttons, as drawn |
| H8 | What was answered is stored with the answer (`record`) and shown in the transcript | Audit |
| H9 | The plan is a `doc` tab. Feedback typed on a plan card is never lost, whichever button follows | Audit, "document on a click" |
| H10 | Esc does not stop a turn. Stop is Ctrl+. and the button, Stop stays while agents of the chat work | The key table lists only Ctrl+.; agents-inbox proposal |
| H11 | The chat menu has five items; the rest moved or went (2.3) | Drawn |
| H12 | Branch runs on the click, without a dialog. Archive runs on the click with Undo and asks only when work would stop | Nothing is lost by either |
| H13 | Void (plan R29): there is no "Open in terminal"; the teaser dialog is deleted | User, 2026-11-25 |
| H14 | Runtime warnings and notes are rows of Context, Log. The transcript shows only what changes the meaning of the conversation (2.7) | "No explaining sentences" |
| H15 | Attachments, drafts and queued text survive every refusal: retry sends files again, Edit on a queued message never drops its text | Bugs N3, N4 |
| H16 | The project chip lists the project's worktrees; a new one is made by the Git area's dialog, opened from that menu | One action in one place |
| H17 | New chat has no Bypass row; a chat gets it in its own menu after the dialog | ADR 0011, `providers-codex.md` 2.2: never for a new chat |
| H18 | Code for chats of the terminal days goes | Their data is not read since the rename; if the lead moves the old data folder, such a chat shows the bar "This chat cannot continue" (2.14) |
| H19 | No hover-only actions (DS rule 10): Copy stands under the last answer and in the context menu of every message | |

---

## 1. Current state

### 1.1 Frontend

Fate: R restyle, W rewrite, X remove, M move.

| Files (LOC) | Responsibility | Fate |
|---|---|---|
| `components/ChatView.svelte` 390 | column, rows, tail, floating buttons, live region, path and image context, Esc | W |
| `chat/timeline.svelte.ts` 1409 | projection of events into items; `chatRows` groups, spaces | keep the projection, replace the row half (from :1162) by `turns.ts` |
| `chat/view.ts` 130 | tail states, queued rows, height guesses | W |
| `chat/tools.ts` 555, `chat/cards.ts` 333, `chat/format.ts` 33, `chat/usage.ts` 154, `chat/ranges.ts` 58, `chat/highlight.ts` 162, `chat/markdownStream.ts` 76, `chat/virtual.ts` 52, `chat/originals.ts` 31, `chat/thumbnails.ts` 50 | words and facts of calls, structured results, formats, window | keep |
| `chat/events/*` about 2240 | event parsers | extend (6) |
| `chat/composer.ts` 474, `drafts.ts` 101, `mentions.ts` 54, `mentionSource.ts` 132, `models.ts` 264, `recentCommands` 56 | composer models | keep; `composerKey` W |
| `chat/lifecycle.ts` 54, `lifecycleMenu.ts` 111, `lineage.ts` 102, `trust.ts` 92, `titleEdit` 29 | menu, lineage, trust, rename | `lifecycleMenu` X, rest keep |
| `components/chat/rows/*` 1,837 in 16, `rows/cards/*` 614 in 7, three tests 607 | rows | W except `ToolDetails`, `UserBubble`, `ThinkingRow`, `FetchRow`, `ImageStrip`, `PdfCard`, `ReadCard`, `GitChips`, `ResourceLinks`, `OutputText` R; `PatchView` X (DS `DiffRows`) |
| `components/chat/{VirtualList 209, AttachmentImage 67, PathLink 64, PathMenu 106, pathMenuState 28, paths 52, resolved 37, PathsHarness 17}` | window, previews, path links | R; `VirtualList` gains anchor restore |
| `components/chat/{StopConfirm 180, SessionDetails 84, TodoCard 109, CompactDialog 62, LineageDivider 72, TrustDialog 318}` | | StopConfirm, SessionDetails, TodoCard X; CompactDialog to CT-1; the others R |
| `components/chat/header/*` 95, `lifecycle/*` 232, `branch/*` 151 (+159 test) | menu items, queue actions, goal, delete, branch | W; `DeleteChatDialog` R |
| `components/chat/panel/*` 797 in 8 (+34 test) | right panel tabs | X (PlanTab, TodosTab here; the rest by their areas) |
| `components/chat/ChatComposer.svelte` 174, `components/Composer.svelte` 239, `components/Home.svelte` 86, `components/composer/*` 1,608 in 12 | composers, chips, menus | W |
| `components/cards/*` 1,610 in 9 (+56 test), `cards/*` 1,368 in 4 | cards and models | components W, models keep and extend |
| `components/markdown/*` 404 | Markdown view | R |
| `components/session/*` 295 (+75 test), `sessions/state.ts` 190 | refusals, `SessionPill` (no importer) | W; `SessionPill` X |
| `components/bypass/*` 266, `bypass/model.ts` 122 | dialog, mode row, badges | dialog R, the rest X or M |
| `components/worktrees/*` 725, `worktrees/model.ts` 61 | chip, dialogs, badges | X here; create and remove dialogs: git.md |
| `components/activity/{ActivityLine 213, KeptNote 65, lineText 95, TaskOutput 88, kinds 56 …}`, `activity/model.ts` 292 | activity line | ActivityLine, KeptNote X; `lineState`, `lineText`, `canMoveToBackground` M to `chat/live.ts` |
| `components/usage/{ContextRing 132, EffortLine 42, UsageAnswer 169}` | ring, popover, typed `/usage` answer | ring X, `UsageAnswer` R |
| `components/LinkDialog.svelte` 121, `stores/links` 85, `links.ts` 50, `components/ExternalLink` 16 | link confirm | BR-4 rewrites the dialog, callers stay |
| `workspace/{links 371, open 86}.ts` | path resolving, opening | keep |

### 1.2 State

`stores/sessions.svelte.ts` 1063 (`LiveSession` :62-174: timeline, parts {cards, options, activity, extensions, alerts, bypass}, draft, attachments, refusal, actionError, pending), `home` 264, `cards` 253 (`CardEntry`, `CardDraft`), `options` 391 (`chipView`, `nextStart`, `fableAsk`), `chatActions` 342, `branch` 89, `lineage` 88, `bypass` 151, `worktrees` 321, `usage` 83, `alerts` 49, `activity` 669, `links` 85, `notices` 30. Settings read: `chat.thinkingSummaries`, `chat.showCostEstimate`.

### 1.3 Commands and events used

`session_{start, send, attach_events, interrupt, stop, set_model, set_permission_mode, apply_settings, remove_folder, options, archive, delete, export_markdown, branch, lineage, lineage_events, cancel_queued, send_now, background, stop_task, set_bypass_opt_in, terminal_command, permission_rules}`, `interactions_open`, `interaction_answer`, `profile_{models, idle_chats, stop_idle_chats, plan_limits}`, `chat_rename`, `attachment_thumbnail`, `project_trust_{status, accept}`, `policy_view`, `worktree_*`, `open_external_url`, `ws_quick_open`, `fs_*`. Events: all of `docs/design/chat-structured.md` §2 and `docs/design/activity.md`.

### 1.4 Tests that pin behaviour

`chat/{rows 19, chat 23, activity 9, attachments 10, background 6, cards 5, lifecycle 9, lineage 6, live 7, mentions 10, models 13, notices 8, slashMenu 14, usage 16}.test.ts`; `cards/{approvals 22, cards 19, scope 2, visibleText 5}`; `sessions/{composer 22, approvals 4, drafts 4, lifecycle 11, replay 8, sessions 32, timeline 3}`; `components/chat/rows/{rows 8, links 5, chips 9}`, `chat/branch 6`, `cards/variants 3`, `session/refusal 3`, `bypass 16`, `worktrees 15`, `chatActions 12`; `c5.test.ts` (3, scanned file regex with a minimum count), `accounts/c5.test.ts`, `slots/slots.test.ts`, `panel/tabs.test.ts`, `layout/registries.test.ts`, `i18n/areas.test.ts`, `dev/mocks/registry.test.ts`. Rust: `crates/runtime-tests` `structured_{cards, elicitation, branch, actions, stream, …}`, `crates/fake-claude/tests/conformance.rs`, `src-tauri/sessions/mod.rs` `user_actions_come_only_from_click_handlers`, `src-tauri/shells/tests.rs:143` `shells_and_sessions_do_not_know_each_other`. `scripts/ui-snapshot.mjs` (3609 lines) finds controls by their words ("Stop (Esc)", "Allow once", "Submit answers", "Take back", …).

### 1.5 Counts

148 classes under 12 px (chat 55, activity 33, composer 18, cards 15, worktrees 13, bypass 6, markdown 3, session 2, usage 2, ChatView 1) and 109 hand-made `<button>` in these folders; 77 lines of the area's strings name Claude.

---

## 2. Target

### 2.0 Frame and blocks

```
HeaderBar 46   title  (branch)  .......  [P Claude Personal 9% left v] [...]  | panel buttons
transcript     padding 20 24 12, scrolls; column max 700, centred; rows 14 px apart
dock           padding 0 24 18, column max 700: notice, goal, checklist, queue, then composer | card | bar
```

| Block [`data-measure`] | Size and look |
|---|---|
| Header [`chat-header` 776 x 46] | shell `HeaderBar pad=22`, gap 8 |
| Account chip [`account-chip` 206 x 26] | `Button quiet sm`, gap 7, avatar 18 radius 6, name, amber tabular "9% left", chevron 13, max 260; component, states and menu of `accounts-settings.md` 2.10, placed here |
| Chat menu button | `IconButton md` `dots`, "Chat menu" |
| Column [`transcript-column` 700] | `role="log"`, label "Conversation", gap 14 |
| Message [`bubble` 304 x 38 for the drawn text] | right, max 78 %, `selected`, radius 14, padding 9 15, `pre-wrap` |
| Work line [`work-line` h 26] | full width, gap 9, `textMuted`, icon 15 (`check`), word, chevron 14 right after the word; a button |
| Answer | Markdown (2.6), paragraphs margin 0 0 8 |
| Foot [`foot` h 26] | gap 12, `Button quiet sm` "Changed files", `IconButton sm` copy |
| Notice | DS `Notice` (`card`, 1 px `line`, radius 8, padding 10 10 10 14, gap 11, icon 17) |
| Divider | DS `Divider label` |
| Composer [`composer` 700 x 90] | `card`, 1 px `edge` (a field's, design-system.md C9), radius 8, padding 13 10 9 14, gap 10; text min-height 24 (New chat 54), grows to 10 lines (203 px) then scrolls, placeholder `textFaint`; row: gap 2, margin-left -6; focus border `text` |
| Send [`send` 32 x 32] | `IconButton lg primary`, `send` 16; Stop: `IconButton lg outline`, `stop` 14, gap 2, left of Send |
| Card [`decision` 700 x 151 for the drawn command] | DS `DecisionFrame attention`, max-height min(60vh, 560), body scrolls, buttons stay |
| Dock part | 8 px between parts |
| "To the end" | `IconButton lg outline` on `card`, `down` 16, centred, 12 px above the dock, only when the end is more than 48 px away |

Frame states: opening a chat shows its header at once; the transcript stays empty for 300 ms, then `LoadingState row` "Loading…" centred; failed read: `ErrorState panel` in the column, title "This chat did not load", the reason, "Try again" (`sessions.reload`). A chat without messages shows an empty column and a focused composer, no words.

Scroll: the view keeps the place per chat (`view.anchor = { key, offset }`), returns to it when the chat is shown again, opens at the end the first time. At the end it follows. A fold, an opened line or a measured height above the view never moves what is read (`VirtualList` anchor).

### 2.1 `new`

Frame by shell 2.10 (column 760, gap 24, padding-bottom 120, "What should we build?" 29/600). `FirstSteps` (shell 2.11) stands between heading and composer while something is missing; its rows are the only place for those actions, so a missing account or project has no chip here.

Composer 760 x 120: text min-height 54, placeholder "Describe a task, or ask anything…". Row: Attach, project chip, account chip (`Button outline chip`), `Divider vertical`, model, permission, effort (`Button ghost chip`), spacer, Send.

| Control | Details |
|---|---|
| Project chip | `folder` 15, name (max 160, ellipsis), chevron 12. With a worktree: `branch` 15 and "atlas, fix-resize". Menu 2.10 |
| Account chip | `DraftAccountChip` of `accounts-settings.md` 2.10, 2.14: avatar 18, short name, limit words, chevron; its menu has one group "Account" and "Link an AI account" |
| Model, permission, effort | 2.10 |
| Send | disabled (.45) until there is text or a file, a project, a usable account. Signed-out account: in its place `Button primary md` "Sign in" (opens the sign-in of that account, the draft stays; Enter does nothing) |

Behaviour
- Account: `resolveAccount`, rule A9 of `accounts-settings.md` (the draft's pick, the project's memory, its latest chat, the latest chat anywhere, the first signed-in one). A pick ends when the project changes or the chat starts, so another project shows its own account (audit bug).
- Model and effort: last choice with this provider (`chat.defaults.<provider>`), a value the account does not have falls back to its default with the notice "{account} has no {model}". Permission: the mode of Settings, General (`chat.defaultPermission`); a mode that policy or model refuses reads "Ask first" with the reason as tooltip. Another provider keeps text, files, project and, where it has it, the mode.
- Send starts the chat and sends text and files in one click chain: `session_start`, then `session_send`. Files without text are allowed (bug N2). Text box and chips are disabled meanwhile, Send shows the spinner. The chat opens when the start returned; text typed after the click stays in the draft.
- Refused: one line above the composer (`ComposerNotice`, 2.7 table); text and files stay. Trust opens the trust dialog (2.16) and goes on from its button. Program missing or too old, sandbox not set up, models not read: `ProgramLine` and menu rows of `providers-codex.md` 2.3.
- `/` lists the commands last known for this project and account (any chat of both loaded in this run, newest first); none known: no list. `@` lists the project's folder (worktree folder when one is picked).
- The draft (text, files, project, picks) lives in `HomeStore`, leaving the screen keeps it.
- Project with a missing folder: line "The folder of atlas was moved or deleted" with "Locate", Send disabled.

### 2.2 Header

Left to right: title, branch, spacer, account chip, chat menu, panel buttons (shell: only while no panel is open and the chat is not beside a page).

- Title: bold, ellipsis, min-width 40. F2 (while the chat is on screen and no field has the focus), double click and the menu's Rename turn it into an input of the same font (height 28, 1 px `lineStrong`, radius 6, padding 0 6, margin-left -7, max 480): Enter and blur save, Esc cancels, an empty text saves nothing. No title yet: "New chat" in `textMuted`.
- Branch (extension): only for a chat in a worktree: `branch` 14 and the branch's last part, 12.5 `textMuted`, max 160; tooltip = folder. Not a button. Removed worktree: struck through, tooltip "The worktree was removed".
- The header has no badges: the bypass state is the permission chip, background work is the Agents button, the state mark is on the tab.

### 2.3 Chat menu

`Menu action`, width 200, rows 36 (icon 16):

| Item | Icon | Does | Off (with `why`) |
|---|---|---|---|
| Rename | `pen` | 2.2 (F2 shown as key) | runtime missing |
| Branch | `branch` | new chat from the end of this one, opened at once with the composer focused (`session_branch`, no text); a spinner stands in the row's place until it opened | no conversation yet: "Send a message first"; working: "Wait until the turn ends" |
| Export | `download` | system save dialog, Markdown; done: notice "Exported" with "Show in Explorer" | nothing to export |
| Archive | `archive` | 2.15 | |

Archived chat: Rename, Export, Unarchive, divider, Delete… (`danger`). Nothing else has a menu for chats (shell: no row menus).

| Gone from the 13-item menu | New place |
|---|---|
| Stop (ends the process) | the composer's Stop (2.9); an idle process ends by itself after 15 min, Archive ends it too |
| Open folder (chat, worktree) | Files panel, Show in Explorer; Git refs, Worktrees |
| Remove worktree… | Git refs, Worktrees |
| Continue in another account | account chip |
| Continue in terminal… (dialog) | deleted (plan R29) |
| Compact now… | Context, Usage |
| Recap | typed `/recap` |
| Copy session id | Context, Loaded, Session row |
| Session details | Context, Loaded, Session |
| Delete… | menu of an archived chat |

### 2.4 Turns

Pure model `chat/turns.ts` over the timeline's items. A **view turn** starts with a message of the user (several in a row join) or, when the CLI started it itself, with its first item; it ends at its `turn`, `failed` or interrupted item or at the next message. A message that joins mid-turn starts a new view turn (the CLI's turn goes on).

Blocks of a turn, in order: `work` (a run of thinking, calls, agents, denials, answered permission cards), `text`, `record` (an answered or lapsed question, plan or elicitation), `divider` (compaction), `note` (2.7).

**Running turn** (and the last turn until it folded): every block shows. A `work` block that a later block follows reads "Worked"; the last one is the live line (2.6) or, when only agents run, nothing but "Started agents".

**Finished turn**: let `a` be the last text that was not withdrawn. The answer is `a` plus the texts directly before it when only quiet steps (checklist and task-list calls) lie between. Everything before the answer folds into one work line at the place of its first block, except what never folds: records, dividers, notes, texts of `LONG_TEXT = 800` characters or more, and "Started agents" while one of its agents still works. Those split the fold into several lines. Work after the answer (a turn that was stopped) is a line after it. A fold that holds only thinking shows "Thought" and only when there is text to read, else nothing. No work, no line.

Words of a work line: "Worked"; "Thought"; a turn the CLI started says why: "Continued after {agent name} finished", "Ran on schedule", "Continued by itself" (`origin` task-notification; wakeup or cron; anything else). Such a line is shown even without work (then without chevron).

Folding waits while the view is not at the end and happens when it gets there or the next message is sent. A line the user opened stays open through the merge: `open` holds item keys, a merged line is open when any member is.

**"Started agents"** (agents icon 16, chevron 14): after the work line of a block that called agents (`web-fetch` excluded), in a running turn or while one of them works. Click: `ui.openAgents(chatId, keys)` with task id or call id. Inside opened work an agent is a step (2.5).

Edge rules: a question, plan or elicitation call has no step (its record stands for it); only the last checklist call of a turn is a step; a permission card that was answered or lapsed is shown by its call's step; an open card is shown by the dock only.

### 2.5 Opened work

A click on a work line (or Enter, Space; `aria-expanded`) opens a bordered list under it (8 px): `card`, 1 px `line`, radius 8, rows split by `line`. The list is part of the windowed rows: each step is its own row and draws its side of the border, so 2,000 steps cost nothing.

Step row 36, padding 0 13, gap 12, 13 px, a button when it has details: time since the turn's start (34, `textMuted` tabular, `m:ss`), word (min 36, `text`), target (mono 12 `textMuted`, ellipsis; a path or address is a link), facts, mark, chevron 13.

| Call | Word | Target | Facts |
|---|---|---|---|
| read | Read | file name | lines `12-40` |
| edit, write, notebook | Edited, Wrote | file name | `+12` `okText` `−3` `errorText` |
| command | Ran | first line | exit code when not 0; commit, push, branch and pull-request chips 22 px |
| search | Searched | pattern | "in 3 files" |
| find, list | Looked for, Listed | pattern, folder | "12 files" |
| page | Opened | host | |
| web search | Searched the web | query | "8 results" |
| MCP | Used | tool | server name, `textFaint`; tooltip its source |
| skill | Used | skill | source |
| agent | Started | its title | chevron opens the Agents panel |
| workflow | Started workflow | name | run state of its task |
| schedule | Scheduled | prompt's first line | "next 14:35" |
| checklist, task list | Planned | | |
| thinking | Thought | | `0:14` |
| several reads or searches in a row | Explored | "4 files, 2 searches" | opens to its calls (indent 59) |
| several edits in a row | Edited | "3 files" | sums |
| other | Used | name | |

Running words are the same verbs in -ing form ("Reading", "Running", …); one table in `chat/tools.ts` serves the transcript, the live line and the Agents panel.

Marks: running `StateMark working`; waiting for an answer dot `attentionFill` ("Waits for you"); failed `x` 14 `errorText`; denied "Denied" `errorText` 12.5; denied without asking "Denied by a rule", "Denied by Auto mode", "Denied by a hook", "Denied by the mode"; stopped before it ran "Stopped" `textMuted`; done: nothing. A card's answer stands before the mark: "Allowed once", "Always allowed", "Denied".

Details (DS `DetailRow`, ground `selected`, padding 11 13, gap 11): what was answered (rule and scope, the reason), then by kind: excerpt with the file's own line numbers (24 lines, "Show all"); the edit as `DiffRows` (2.8); command and output (mono 12.5/20, 14 lines then "Show all", at most 420 px); results as links; images and PDF pages (2.8); MCP resources; JSON input (`CodeBlock json`); nested steps of a forked skill; thinking as Markdown 13 `textMuted`. No output: "No output" `textMuted`; a call denied on its card never ran and shows its input and the answer only (what the CLI returned in its place is no output). Cut: "The rest was not kept ({size})". A running command shows its live output when the provider sends it (`toolOutputDelta`, capability `liveCommandOutput`): last 200 lines, at most 260 px, follows the end until the user scrolls.

Folded texts inside opened work are rows of the list without time: Markdown 13.5, padding 9 13. Last row of a finished line: `1m 12s` left, `31k tokens` right (13 `textMuted`, `kTokens` of `lib/usage/tokens.ts`); nothing else prints tokens, cost is gone.

Hidden characters show as tokens everywhere (`VisibleText`).

### 2.6 `work`: live work and text

**Live line**: the last work block of a running turn. Same geometry as a work line: spinner 12 in the 15 px icon box, words, chevron (opens the steps so far). Words by precedence: `Starting` (process starts), `Retrying in 8s` (API retry, counts down), `Compacting the context`, the running call ("Reading lifecycle.rs", "Running cargo test", "Writing resize.rs" while its input streams), `Thinking`, `Working`. No time, no tokens. Hidden while text streams, while a card waits and while only agents run; it appears 300 ms after the last text so it does not flicker. `aria-live` off (the region of 2.13 announces).

"Run in background": `Button ghost sm` at the line's right end, when a main-thread command or agent call has run for 2 s and the provider can move it (capability `moveToBackground`, `session_background(toolUseId)`). Busy until `subagentBackgrounded` or the live set names it; refused: the reason as a notice.

**Streaming text**: Markdown block by block, caret as today; a code fence shows its block while it streams. Links and paths are live only in finished blocks.

**Markdown**: h1 17/600, h2 15/600, h3 and lower 13.5/600 (margin 14 0 6); lists padding-left 20, items 2 apart, task boxes 15; quote: 2 px `lineStrong` at left, padding-left 12, `textMuted`; rule 1 px `line`; table: 1 px `line` radius 8, head 12.5 `textMuted`, cells padding 6 10, scrolls sideways; `CodeText`; `CodeBlock` with Copy, code 12.5/20, more than 60 lines: first 40 and "Show all"; formula as today; image max-height 360 radius 8 with 1 px `line`, opens the lightbox; link: `text` with a 1 px `textMuted` underline; path link: `CodeText` with the underline on hover and focus.

**User's message**: as drawn. More than 12 lines: cut at 12 with a fade and `Button ghost sm` "Show all" under it. Files above it, right aligned, gap 8: image 80 x 80 radius 8 cover, others a chip 26 (`file` 14, name max 220). Waiting for the runtime: opacity .6. Not sent: 12.5 `errorText` "Not sent" and `Button ghost sm` "Try again". Dropped by Stop: 12.5 `textMuted` "Not read, stopped before". Tooltip: date and time.

**A message from outside** (`userMessage` with `injected`, not parsed today): left, 2 px `lineStrong` at the left, padding-left 12, 12.5 `textMuted` "From another session" or "From a channel", then the text.

**Context menu** of an answer: Copy answer, Copy selection (with one). Of a message: Copy, Branch from here (only on the last message, only when nothing runs; `session_branch(fromItem)`). Of a code block: Copy.

**Foot** at the end of a CLI turn: "Changed files" when it changed some, and Copy under the last answer of the chat (copies the answer's Markdown; the icon is `check` for 1.4 s). Older answers have a foot only when they changed files, without Copy. A view turn that a mid-turn message closed has no foot, the CLI turn's end lists all.

**Changed files**: `turnFiles` (`chat/turnFiles.ts`, moved out of `workspace/review.ts` by FE-1) over the turn's finished edits and writes, agents' included. One file: its tab in Diff (`openFile(target, stat, { mode: 'diff' })`), unchanged against HEAD or without a repository in Edit at the first changed line. Several: `Menu pick` 330 with rows 36 (letter, name, folder `textFaint`, `+n −m`), each opens the same way. A file that is gone: row in `textMuted` with "deleted", not clickable. The numbers are the turn's own patches. While the turn runs there is no foot.

### 2.7 `limit`, failures, notes

A turn that ended badly ends with exactly one line; the CLI's own error sentence (an assistant message flagged as an error) is not shown as an answer.

| `turnFailed.cause` (6.2) | Line | Action |
|---|---|---|
| `limit` | `Notice` `clock` "Limit reached until 21:00"; by window "Weekly limit reached until Thu 21:00", "Opus limit reached until Thu 21:00"; no time "Limit reached"; credits "The plan's included usage is used up". The text stays after the reset and after a move | none, never another account |
| `auth` | `alert` "{account} is signed out" | Sign in |
| `overloaded` | "{agent} is busy" | Try again |
| `contextFull` | "The context is full" | Compact (`/compact`) |
| `modelNotFound` | "The model {name} is not available" | Choose a model (opens the model menu) |
| `sandbox` | "The Windows sandbox failed: {reason}" | Set up |
| `network` | "No connection to {agent}" | Try again |
| `maxTurns`, `budget` | "Stopped at the turn limit", "Stopped at the budget" | none |
| `start`, conversation gone | "{agent} no longer has this conversation" | New chat with a summary (hand-off dialog, same account) |
| `start` with subtype `continueFailed` | "{agent} did not continue this chat in {to}" | Back to {from} (AS-3) |
| `start` other, `exit` in a turn | "{agent} did not start", "{agent} stopped" | Try again |
| `other` | "The turn failed" | Try again |
| stopped by the user | work-line look: `stop` 14, "Stopped", `textMuted` | |

Times: `formatWhen` (today `21:00`, else `Thu 21:00`, over 6 days `Nov 28`). The raw sentence is the notice's second line, 12.5 `textMuted`, three lines, selectable, "Details" unfolds the rest (exit code and last stderr lines of a process that ended, cleaned). "Try again" sends the last message with its files again, on the click, never by itself. Errors use the neutral border, the icon is `errorText`.

Model refusal: `Notice` `shield` with the CLI's sentence; a withdrawn answer is a work line "Withdrawn answer" that opens to it; a rerouted model the muted line "Answered by {model}". Compaction: `Divider` "Context compacted" (live: the live line). Lines that may be added by the runtime as muted work-line rows (icon 15 `info`), because approvals are asked again: codes `toolsRestart`, `bypassRestart`, `chatEvicted`. Every other warning, notification, classifier or idle note is a row of Context, Log only.

Composer notices (`Notice` above the dock's other parts, one at a time, newest wins, `onclose`): a refused send or start, a failed pick ("The model was not changed: …"), a failed queue action. Refusals:

| Code | Sentence | Action |
|---|---|---|
| `notSignedIn` | {account} is signed out | Sign in |
| `identity`, `chatIdentity` | This chat started under another sign-in of {account} | none |
| `cliMissing`, `belowGate` | `ProgramLine` of `providers-codex.md` 2.3 | How to install / How to update |
| `bridge` | The local bridge is not running | Try again |
| `busy`, `conversationOpen` | This chat is open elsewhere | Try again |
| `profileCap` | {account} runs as many chats as it may | Stop idle chats (menu of their titles, "Stop all"; same account only) |
| `profileBusy` | All chats of {account} are busy | Try again |
| `backgroundWork` | {agent} is still finishing background work | Stop it (`session_stop(force)`) |
| `runtimeFilesChanged`, `internalError` | Monolith's files for this chat changed / Monolith hit an error in this chat | Stop the chat |
| `apiKey` | {account} would use an API key | none |
| `removed` | This account was removed | New chat |
| `worktreeRemoved` | 2.14 bar | |
| other | The message was not sent: {message} | Try again |

Nothing typed is lost: a refused send puts text and files back.

### 2.8 Diffs, files, links, previews

**Diff** everywhere in the area (card body, step details): `components/chat/DiffBlock.svelte` around DS `DiffRows` (rows 21, gutters 24, added and removed tints 15 %). Head 30 inside the block: path link (opens at the first changed line), spacer, `+n −m`, for a finished edit `Button ghost sm` "Diff" (the file tab in Diff). A patch over several files is one block per file. 3 lines of context, `gap` rows open on click. More than 400 rows: the first 400 and "Show all {n} lines"; large inputs stay plain (removed, then added) with the worker of `diff/`. New file: added rows only. No review buttons. In a card at most 360 px high.

**What a chat opens**: a path link opens its file tab (`openResolved(resolved, line)` of `files-editor.md` 5.1): text in Edit at the line, others in their viewer, an HTML file as source. `file` and `chd` themselves belong to Files and Git; the chat passes target, line and `mode`. A path that does not exist is plain `CodeText`. Resolving: in batches per tick, the chat's roots first, then files the chat touched (kept).

**Path menu** (right click, Shift+F10 on a path link): Open; Open in browser (HTML); Add to message; divider; Show in Explorer; Copy path; Copy relative path.

**Web links**: every click goes to the link dialog (`browser.md` 2.10, `webu`); nothing opens by itself. Callers here: `markdown/Inlines`, `ToolDetails`, `ResourceLinks`, `FetchRow`, elicitation card, `ExternalLink`.

**Previews**: images of results (80 x 80, radius 8, gap 8), PDF pages with "Page 3 of 12", Markdown images from the project; a click opens the lightbox: scrim `rgb(0 0 0/80%)`, image at most 92 % of the window, arrows between images of the same row, `IconButton` close, Copy, Open file; Esc and a click outside close. Loading: `selected` box of the final size; failed: box with `image` 17 `textFaint` and tooltip with the reason.

### 2.9 Composer in a chat

Order in the dock: composer notice, goal line, checklist line, queue, composer.

Placeholder "Reply…", while a turn runs "Add a message to the queue…". Row: Attach, model, permission, effort, spacer, context (2.12), Stop, Send.

| State | Stop | Send |
|---|---|---|
| idle | absent | enabled with text or files |
| a turn runs | shown | shown, queues |
| agents of the chat run, no turn | shown: stops the agents | sends |
| Stop pressed | spinner; after 8 s without an end it is "Stop now" (tooltip) and ends the process (`session_stop(force)`); a process that other chats share (Codex) asks first, `providers-codex.md` 2.8 | as before |
| sending | | spinner |
| review or compaction of a provider that takes no message | shown | disabled; placeholder "{agent} takes no messages now", the text stays |
| runtime missing, trust running | | disabled with `why` |

Stop = `sessions.stopWork(id)` (agents-inbox): the turn first, with no turn the chat's agents. Commands in the background are not touched. With a CLI that cannot spare background work (`perTaskStopAffordance` false) `ConfirmDialog` "Stop background work too?" / "Stop all".

Keys in the box: Send, New line (keymap `chat.send`, `chat.newLine`; AltGr and an open IME composition never count), ArrowUp in an empty box = Edit of the last queued message, Ctrl+Shift+V pastes the picture of a mixed paste, Tab leaves the box. Ctrl+J is no longer a new line. Esc closes an open list, else does nothing.

Files: Attach opens the picker (images, PDFs, UTF-8 text; limits as today: 10 files, 5 MB an image, 10 MB a document, 30 MB in all); paste and drop do the same. Over the composer a drag shows its border dashed, `hover` and "Drop to attach". Draft files sit above the text, gap 8: image 64 x 64 radius 8, other files a chip 30 (`file` 15, name max 180, size 12.5 `textFaint`), each with an `xs` close button on its corner. A refused file: composer notice "photo.bmp: images, PDFs and text files only" (one sentence per reason).

Narrow (container of the composer): under 560 the effort chip shows its icon only, under 500 permission, under 440 model; New chat: under 640 the account chip shows its avatar only, project name max 110. Names stay in tooltips. Chips never wrap; Send and Stop never leave.

### 2.10 Pickers

All `Menu pick` (DS), opened upwards in a chat, downwards in New chat when there is room. A pick closes the menu and applies: live where the CLI takes it, else with the next message. Pick on its way: the chip shows a spinner in place of its icon; refused: composer notice, the chip shows what runs.

| Menu (width) | Content |
|---|---|
| Model (300) | one row per model of the account's catalog: name; muted second line = the catalog's own description; check; the provider's default carries "Default" `textFaint`. Loading: row "Loading…"; no catalog yet: the rows it knows; failed: reason and "Try again". A model with the flag `usageCredits` (set by the provider): second line "Uses credits" `attentionText`; the first pick of it per chat asks with `ConfirmDialog` "Use {model}? It is billed to usage credits." |
| Permission (300) | the provider's modes in its words (`modeLabel`): Ask first ("Asks before edits and commands"), Accept edits ("Asks before commands"; Codex "Work in the folder"), Plan ("Changes nothing"), Auto ("Checks each action itself"), divider, in a chat only: Bypass ("Never asks", `attentionText`). Second lines stay: modes are unclear without them. Not usable: disabled with `why` ("Set by your organization", "{model} has no Auto"). Bypass opens the dialog (2.16) unless the chat has its opt-in; picking another mode leaves it |
| Effort (200) | Default, then the model's levels in its order, Ultracode last where the provider and model have it ("Plans big tasks as workflows"). Picking a level turns Ultracode off. Hidden for a model without levels. The chip shows what the CLI applies ("Medium"); the CLI's cap reads "High, capped" in the tooltip |
| Project (300, New chat) | label "Project", picks: `folder` 16, name, "Missing" `attentionText`, check; a `SearchField` over eight projects; under the picked project its worktrees (indent 26, `branch` 15, branch name) as picks. Divider, Add "New worktree" (opens `NewWorktreeDialog` of git.md; Create picks it; disabled with the reason when the folder is no repository), Add "Add project" (system picker, adds and picks) |

Picks on their way "from the next message" say so in the chip's tooltip.

Permission words: `default` is "Ask first" everywhere (chip, cards, Context, Settings), `plan` "Plan", unknown modes show as the CLI names them.

### 2.11 `/`, `@`, checklist, queue, goal

**`/` list**: DS `PickList` in a popover as wide as the composer, 6 px above it, at most 320 high. Groups: Recent (5), Project, Account, Plugins, Connectors, Built in; row 36: `/name` with the matched letters bold, argument hint `textFaint`, description muted, source right 12.5 `textFaint`. At most 200 rows, then "Type to find more" (muted). Commands that need a terminal are not listed. Up, Down, Home, End, Enter and Tab pick, Esc closes. **The list owns Esc whenever it is open, matches or not** (audit): nothing: "Nothing matches", loading: "Loading…". It opens for a `/` at the start of the text and stays closed after Esc until the word changes. A chat whose CLI never ran in this run lists the last known commands.

**`@` list**: same look; rows `file` / `folder` 16, name, folder; from the running CLI or, without one, from the folder; 150 ms after typing. A folder pick goes into it. Same Esc rule, "No files", "Loading…", failed: the reason.

**Checklist line** (`CardList`, one row 36, above the queue): `list` 15, the item in progress (its active form; none in progress: the next pending one), `ProgressBar` 110, chevron 13. Click opens the items upwards inside the same card (rows 30, at most 8 then scroll): done `check` 14 `okText` and `textMuted`; in progress `StateMark working`; pending ring 8. No count, no second place (panel tab, Activity, sticky card go). Shown while an item is open and the list moved in the last or running turn; gone when all are done (after 1 s) or a later turn never touched it. Setting Checklist off: never.

**Queue** (`CardList` of rows 36): `clock` 15 `textMuted`, text one line, `clip` 14 with files, then `IconButton sm`: "Send now" (`send`), "Edit" (`pen`), "Remove" (`x`). More than four scroll. Order is the CLI's. Edit takes the message back and puts text and files before what the composer holds (blank line between), focus in the box. Remove takes it back and drops it with notice "Message removed" and Undo (puts it into the composer). Send now interrupts and sends it next; the turn it stopped ends with its "Stopped" line before the message, whose own turn runs on (also in a replay). When the running turn reads the message instead (the CLI moved its work to the background), nothing stopped: that turn ends where it ends, a limit as a limit. Buttons wait (spinner) until the CLI's receipt; refused ("already read"): the row goes when the events say so and a notice tells it. A queued message the CLI reads moves into the transcript at that place. A provider without one of the actions hides its button.

**Goal line** (only while a typed `/goal` holds, above the checklist): row 36, `target` 15, the condition, `IconButton sm` "Clear" (sends `/goal clear` as the user's message).

### 2.12 Context left

Left of Stop and Send, only when 20 % or less of the auto-compact threshold (else of the window) is left: `Button ghost sm` "12% context left" in `attentionText` tabular. Click: `layout.openPanel('context', { tab: 'usage' })`. Nothing else shows the figure in the chat. While compaction runs it is hidden.

### 2.13 `dec`: permission card

In place of the composer (draft, files, queue stay and come back). The oldest open card shows; with several, `IconButton sm` previous and next (chevrons 13) stand left of the context word, no number. The dock's goal, checklist and queue stay above the card.

Frame: title bold, spacer, context word (project name, `textMuted`). Lines under the title only when true, 12.5: "Asked by {agent title}" (`textMuted`); "In {folder}" (runs outside the chat's folder); "Outside the project: {path}" (`attentionText`); "Server {name}, from {source}"; "Asked because of a rule {where}: {rule}" / the CLI's reason; guards in `attentionText`: "Holds hidden characters, shown as codes", "{agent} asks you to decide this yourself", "{agent} suggests denying this". Countdown in the last 10 min: "9:59 left" right of the context word, tabular; only an elicitation the bridge's hook holds has a time (it then goes back to Claude Code unanswered); a card of Claude Code's own requests has none and waits for the user (hard constraint 4).

| Kind (`payload.toolKind`; by name only for old stored cards) | Title | Body |
|---|---|---|
| `bash` | Run this command? | box: `ground`, 1 px `line`, radius 8, padding 10 13, mono .92em, wraps, at most 240 |
| `edit`, `write` | Edit {file}? / Write {file}?, several files: Make these edits? | `DiffBlock` per file |
| `read`, `search` | Read this file? / Search here? | box with path or pattern |
| `web` | Open this page? / Search the web? | box with address or query; host bold |
| `network` | Connect to {host}? | box with host and purpose |
| `access` | Give more access? | rows of what is asked (folders, network) |
| `stdin` | Type into the running command? | command, then the text |
| `skill` | Use this skill? | name, arguments |
| `task` | Start an agent? | title, type; prompt box, scrolls |
| `mcp` | Use {tool} of {server}? | JSON input as `CodeBlock` |
| workflow | Run this workflow? | name, planned phases as rows, "Script" unfolds |
| folder access | Use this folder? | path box |
| other | Allow {name}? | JSON input |

Buttons: `primary` "Allow once" with hint "Ctrl Enter"; `quiet` "Always allow…" (absent without suggestions or with managed-only rules); a borderless input that fills the row's gap, placeholder "or say what to do instead" (Enter = deny with it); `danger` "Deny". With a guard: Allow once is `quiet` without hint, focus on Deny, no key approves.

**Always allow…** (`Menu action`, 344): per suggestion a label with the rule in mono, then the scopes the card offers, in the runtime's order: "In this chat", "In this project, for me", "In this project, for everyone" (asks first: `ConfirmDialog` "Save for everyone in this project?"), "In all my projects"; a provider's own scopes as its full sentences ("example.com, in every chat of this account"); tooltip = the file. Nothing is offered that the request did not offer. A mode suggestion: label "Mode", row "Accept edits in this chat". A folder suggestion: label "Folder", row with the path. A row saves and allows on its click.

Keys (keymap, only while the focus is in this chat's column or nowhere, the chat tab is on screen and no dialog, menu or list is open): `card.allow` Ctrl+Enter = the primary button; `card.deny` Ctrl+Backspace = Deny with the typed reason, not while a text field other than the reason has text; `chat.stop` Ctrl+. = Stop. Esc closes an inner menu only. Nothing answers in the first 700 ms after the card came or changed. Focus moves to the card's frame only when it was in the composer or nowhere, and back to the composer after the answer.

States: sending: the pressed button is `busy`, the rest disabled; failed: 12.5 `errorText` under the buttons "Not sent: {message}"; expired, withdrawn by Stop, process ended: the card goes, its step or record says it. The Inbox, Ctrl+J and the tab focus the card (`sessions.focusRequest`).

Announcement (`role="status"`): "{title}" when a card opens, "{agent} finished" when a turn ends; never in a replay.

### 2.14 Other states of the dock

| State | In place of the composer: `card`, 1 px `lineStrong`, radius 8, 52 high, padding 0 10 0 14, icon 17, text, spacer, `quiet md` |
|---|---|
| Archived | `archive` "Archived" / Unarchive |
| Worktree removed | `branch` "The worktree was removed" / New chat (project preset) |
| Folder missing | `folder` "The folder is missing" / Open settings (Projects) |
| Fork failed, conversation lost, a chat from the terminal days | `alert` "This chat cannot continue" / New chat |

**Open in terminal**: void (plan R29); the rest of this paragraph is not built. Was (only with capability `terminalResume`): the provider's own program in a tab of the terminal panel, in the chat's folder, on this conversation (6.4). The chat's process ends first (a turn or agents running: `ConfirmDialog` "Stop and open in the terminal?" / "Stop and open"). Monolith writes nothing into it. While it runs the chat is locked, the bar above stands, the tab's name is "{agent}: {title}". When it ends the bar goes, and a divider "Continued in the terminal, 19:42" stands where the chat left off: what happened there is in the CLI's memory, not in this transcript (tooltip says so). The CLI's own trust question is answered by the user there.

### 2.15 Archive, export, delete

Archive: at once; the strip shows New chat of that project (shell 2.3); notice "Archived “{title}”" with Undo, which opens it again. A turn, agents or commands of this chat run: `ConfirmDialog` "Stop and archive?" listing what stops. Idle process: ended silently. Unarchive: from the bar, the menu, Undo.

Automatic archive: void (plan R29); chats are archived only by the user. Was: chats not used for `chat.archiveAfterDays` (30; 7, 30, 90, Never) archive at start and once a day: not in the strip, no process, no open card, no terminal. The first pass that archives anything pushes one notice "{n} chats older than 30 days were archived" with Undo; later passes are silent, Search finds them.

Delete: `ConfirmDialog alert` "Delete this chat?", text "{agent} keeps its own copy of the conversation until its cleanup removes it.", `danger` "Delete". A failure stays in the dialog. The number of days is not said: it is the CLI's effective `cleanupPeriodDays`, which a managed policy may set over Monolith's pin, and Monolith reads no managed value.

### 2.16 Trust, bypass, branch

- **Trust dialog** (restyled here, AS-4 adds "Stop trusting" in Settings; `Dialog lg`): title "Trust {project}?" (worktree: "Trust the worktree {name}?"), `CardList`s per kind (Hooks, MCP servers, Permissions, Settings, Instructions…): name mono, second line what it does, chips 22 ("runs a program" in `attentionText`); Cancel, primary "Trust" (`settleMs` 700). Loading, failed (reason, Try again), changed since last time (label "New since you trusted it"). It never opens by itself: a start, send, retry, branch or Settings does it and goes on afterwards.
- A new worktree whose trust items have the same fingerprint as the trusted project does not ask again (6.7; open question 2 of section 10).
- **Bypass dialog** (`Dialog md`): title "Bypass permissions?", list of four short lines (runs commands and edits files without asking; explicit ask rules still ask; this chat only; the process restarts with the next message), Cancel (focused), `danger` "Turn on". Each time.
- **Branch**: 2.3; the new chat shows the parent's history above `Divider` "Branched from {title}, 19:42"; a parent that is gone keeps its name, unlinked.

### 2.17 `moved`

A chat changes its account in place (`accounts-settings.md` A1): one row, one title, one transcript. The timeline item `accountMove { seq, name, at, undoable }` (event `accountMoved`, AS-3) is a `Divider` at its place in time, "Continued in {to}, 19:42" (another day "Dec 23, 19:42"), with the name stored then. While the move is unused, `Button ghost sm` "Undo" stands after the text (`continue.undo(chat)`, AS-3); a move that was undone never shows. A chat handed off from another provider starts with "Handed off from {title}" (the title is a link). A move the CLI did not follow is a failure line (2.7); its "Back to {from}" undoes the user's own move and is not an offer of another account.

Nothing else changes in the chat: composer, draft, queue, chips and folders stay; the bypass opt-in and extension switches start over. The header chip is the only sign besides the divider.

### 2.18 Question, plan, elicitation

**Question** (`DecisionFrame`): header word 12.5 `textMuted` ("Auth method"), question bold 13.5 (wraps), options as `CardList` of rows (`Radio` or `Checkbox` 16, label, description 12.5 `textMuted`; min 38), last row: the same control and a bare input "Something else" (typing selects it). Several questions: one at a time, dots 6 px in the row between the buttons (filled = answered), no numbers. Buttons: primary "Next" or "Answer" (hint Ctrl Enter; disabled with `why` "Choose an answer"), ghost "Back", spacer, ghost "Skip". **Own words go with Answer like any other choice** and never need Decline. Keys: arrows and Space in the list, 1-9 select (never answer) while the list has the focus. Answers stay when the chat or question changes.

**Plan**: title "Approve this plan?" (Codex: "Continue with this plan?"); the buttons come from the request: its first allow option is the primary, the others are the menu of the mode chip; body: the plan's first lines as Markdown in a `ground` box at most 132 high with a fade, under it the row `plan` 15 "Open the plan" chevron (the whole body opens it). Buttons: primary "Approve" (hint); `Button ghost chip` "then Ask first" (`Menu pick`: Ask first, Accept edits, Auto; disabled with `why`); input "or say what to change"; outline "Keep planning". Text + Keep planning: the plan's feedback. Text + Approve: approved, and the text is sent as the next message on the same click (`answer`, then `session_send`; if the answer fails nothing is sent and the text stays). A mode that could not be set afterwards is a composer notice.

**Plan document** (`doc` tab, shell: `layout.openDoc(chatId, 'plan', 'Plan')`): header 46 "Plan", chat title muted, spacer, ghost icons Copy and Save as Markdown; body scrolls, Markdown column 760, padding 26 34; while its card is open the same card stands at the bottom (dock geometry), so it can be answered there. A newer plan replaces the text; a record opens its own version. Not in memory any more (restart): rebuilt from the chat's events; none: `EmptyState` "This chat has no plan".

**Elicitation**: title = the server's display title, else "{server} asks"; its message as plain text; fields (DS `Field`s: text, number, switch, select, checks; order and errors as today). Buttons: primary "Submit" (hint), spacer, ghost "Decline". Address mode: the address in a mono box, primary "Open" (link dialog), then a line with spinner "Waiting for {server}" until it confirms. Values are never stored or logged. Part of the form cannot be shown: "Part of this form cannot be shown here", only Decline.

**Unknown request**: title "{agent} asks for something Monolith cannot show", the JSON, Deny.

### 2.19 Records in the transcript

| Answer | Shown as |
|---|---|
| permission | in its step: "Allowed once", "Always allowed" + rule and scope in details, "Denied" + reason |
| question | `CardList`, one row per question: question 12.5 `textMuted`, answer 13.5 `text` (own words as typed, several joined by ", "); skipped: "Skipped" `textMuted` |
| plan | work-line look, `plan` 15: "Plan approved" (chevron, opens the document) or "Kept planning" with the feedback as the next row in the question look |
| elicitation | work-line look: "Answered {server}", "Declined {server}", "{server} confirmed" |
| not answered | "Not answered in time", "Withdrawn", `textMuted`, with the card's title |

Old events without a record: "Answered".

### 2.20 Keyboard

| Action id | Default | Where |
|---|---|---|
| `chat.send`, `chat.newLine` | Enter, Shift+Enter | composer |
| `card.allow`, `card.deny` | Ctrl+Enter, Ctrl+Backspace | 2.13 |
| `chat.stop` | Ctrl+. | chat column on screen |
| fixed | F2 rename; Up in an empty box edits the last queued message; PageUp, PageDown, Home, End, arrows scroll the focused transcript; Alt+Up and Alt+Down move the focus from message to message; Enter on a work line; Shift+F10 context menus of the focused message or answer; Tab order header, transcript, dock | |

### 2.21 Beside a page, narrow, zoom

In the split (browser 2.9) the chat column is 360 px or more: transcript padding 20 16 12, dock 0 16 14, bubble max 86 %, chips collapse (2.9), card buttons wrap (the reason input takes its own row, under the buttons before it and over the refusal, the order Tab goes), the header shows avatar and chevron only under 420. Keys act only while the focus is in the column. Floating panels lie over the chat, its layout stays.

### 2.22 Accessibility, motion, speed

Transcript `role="log" aria-live="off"`; each turn `role="article"` with the message as its name; work lines `aria-expanded`; card `role="group"` labelled by its title, `aria-describedby` the body; chips named "Model: Opus 5.5"; every icon button has a name; focus never lands on `body` after a card, menu or dialog closes, nor when a control goes with its own action (Stop, a queue row's Send now and Remove, the goal's Clear, a move's Undo: the box or the transcript takes it; To the end: the transcript; Show all: what it opened; Branch, Archive and Delete: the tab that opens in its place). Reduced motion: spinner still, no fades. Budgets: opening a chat of 5,000 items under 150 ms of script; one event batch over 2,000 items under 4 ms (rows of finished turns are cached); streaming at 60 fps; opened work of 2,000 steps scrolls without a frame over 16 ms.

### 2.23 Words and providers

Words as written above; sentence case, no full stop after a label. `{agent}` and `{program}` come from `agentWord` / `programWord` of `lib/providers`; no string of this area names a vendor. What exists depends on `providers.of(session.providerId).capabilities` (`queue`, `sendNow`, `takeBack`, `fork`, `forkAtMessage`, `denyMessage`, `thinkingText`, `liveCommandOutput`, `compact`, `attachments`, `planMode`, `autoMode`, `bypassMode`, `ultracode`, `checklist`, `todos`, `backgroundCommands`, `moveToBackground`, `schedules`, `workflows`, `terminalResume`): a missing one leaves the control out, it is never disabled for that reason. `queue: 'steer'`: the message joins the running turn at once and has no queue row. `denyMessage: 'steer'`: the reason is sent after the denial on the same click. Text of `agentText.phase` `commentary` belongs to the work, whatever its length; `final` is the answer; without a phase the rules of 2.4 hold.

### 2.24 Screens

| Screen | What this area draws | Where |
|---|---|---|
| `new` | composer, pickers, notices | 2.1, 2.9, 2.10 |
| `work`, `one`, `ctx*` | header, transcript with "Worked" and "Started agents", composer with Stop and Send | 2.2, 2.4 to 2.6, 2.9 |
| `dec` | transcript, permission card | 2.13 |
| `limit` | limit line, composer | 2.7 |
| `acc` | place of the chip | 2.0, 2.2 |
| `moved` | divider | 2.17 |
| `changes`, `webu` (under the dialog) | foot with "Changed files" | 2.6 |
| `file`, `chd` | what opens them from the chat | 2.8 |
| `webu` | callers of the link dialog | 2.8 |

---

## 3. Remove

Importers by `grep -rlE "/<Name>\.svelte'"` over `apps/desktop/src/lib` (2026-11-24); tests not listed go or are rewritten with their file.

| What | Importers outside itself | Note |
|---|---|---|
| `components/activity/{ActivityLine,KeptNote}.svelte`, `lineText.ts` | `ChatView` | words to `chat/live.ts` |
| `components/chat/StopConfirm.svelte` | `ChatView`, `activity/ActivityTab` (AI-2 removes) | |
| `components/chat/SessionDetails.svelte` | `layout/ChatTab` | with CT-1 |
| `components/chat/TodoCard.svelte`, `panel/TodosTab`, `activity/ChecklistSection` | `ActivityLine`, `ChecklistSection`, `TodosTab` | one checklist line |
| `components/chat/panel/{PlanTab.svelte,plan.ts}` | `panel/tabs.ts`, `sessions/approvals.test` | plan document; the rest of `panel/` by their areas, last one deletes `tabs.ts`, `tabs.test.ts`, `PanelEmpty` |
| `components/chat/header/*`, `lifecycle/{HeaderLifecycleItems,LifecycleMenuItems,GoalChip,QueuedActions}.svelte`, `chat/lifecycleMenu.ts` | `layout/ChatTab`, `ChatRow`, `composer/slots`, `ChatView`, `slots.test` | `HEADER_BADGES`, `HEADER_MENU_ITEMS` end |
| `components/accounts/{TerminalItem,TerminalDialog}.svelte`, `accounts.terminalCommand`, IPC `session_terminal_command`, `accounts.rs` `TerminalCommand`, `shell_commands`, `terminal_command` | `header/slots`, `AppShell`, `runtime/{ports,ipc,index}`, mocks | replaced by 6.4 |
| `components/accounts/ContinueAccountItem.svelte`, `components/composer/{AccountChip,AccountContradiction,HomeAccountChip}.svelte`, `composer/accountReason.ts` | `header/slots`, `composer/slots`, `Composer` | accounts area's chip; dead "Coming soon" (`ContinueAccountItem:19`, `AccountChip:87`) |
| `components/composer/{FableConfirm,WarningBanner,OptionChips}.svelte`, `composer/slots.ts` | `ChatComposer`, `Composer` | menus of 2.10, notices of 2.7 |
| `components/usage/{ContextRing,EffortLine}.svelte`, `components/extensions/ExtensionsChip.svelte` | `composer/slots`, `panel/UsageTab` | with CT-1 |
| `components/bypass/{BypassBadge,HeaderBypassBadge,TitleBarBypassBadge,SidebarBypassBadge,BypassModeItem}.svelte` | `header/slots`, `titlebar/slots`, `sidebar/slots`, `OptionChips` | |
| `components/worktrees/{BranchBadge,WorktreeChip,WorktreeGlyph,OpenFolderItem,RemoveWorktreeItem,CreateWorktreeDialog}.svelte` (the dialog goes when git.md's `NewWorktreeDialog` exists; until then New chat opens it restyled), `WorktreesStore.{begin,pickBase,reviewTrust,confirmCreate,cancelCreate,wants,setOn,setBase,baseFor,homeOf}` | slots, `AppShell`, `Composer:113` | `NewWorktreeDialog` of git.md |
| `components/chat/branch/{BranchDialog,BranchItem,BranchGlyph}.svelte`, `chatActions.{branching,askBranch,editBranch,cancelBranch,confirmBranch}` | `AppShell`, `header/slots`, `sidebar/slots`, `ChatView:276,361` | `chatActions.branch` |
| `components/chat/rows/{TurnFooter,SubagentBlock,TailRow,NoteRow,CardRow,DenialRow,ToolGroup,ToolIcon,ChatRowView}.svelte`, `rows/cards/PatchView`, `components/cards/{DiffView,InteractionCard,PlanBody,PermissionBody,variants.ts}` | each other, tests | new components (5.2) |
| `components/session/{SessionPill,RefusalCard,CapRefusal}.svelte` | pill: none | `RefusalNotice` |
| `view.ts` `TailKind`, `tailRow`, `queuedRows`; `timeline.svelte.ts` `chatRows`, `ChatRow`, `groupSummary`, `editSummary` (move to `steps.ts`) | `ChatView`, tests | |
| PTY days: `transport === 'pty'` (`ChatView:50`, `lifecycleMenu:44`, `chatActions:244`, mocks), `chat.readOnly.*`, `refusal.terminalSession.*`, `[data-read-only]`, "Branch" of a terminal chat | | H18 |
| `InteractionAnswer.interrupt` in the UI ("Deny and stop"), `permissions.openFor` ("View rules…") | `InteractionCard:744,756` | the core field stays for adapters |
| Bare keys Enter, 1-4, Esc on a card (`keyOption`, `keyedOptions`, `aria-keyshortcuts`), Esc in `composerKey`, Ctrl+J | `cards/model.ts:394-411`, `composer.ts:42-43` | |
| Setting `chat.showCostEstimate` | `TurnFooter:25`, `ChatsSection`, `stores/settings`, `settings.rs:24,76,192` | ignored when stored |
| i18n: 408 keys have no other user once the files above are gone (accounts 41, activity 57, branch 15, bypass 10, cards 73, chat 63, composer 34, extensions 4, lifecycle 24, panel 15, policy 2, previews 5, session 14, settings 1, usage 8, worktrees 42; measured with a script over every quoted key); what the new components say replaces them, see 5.5 | | |

Must stay: `cards/visibleText.ts`, `cards/schemaForm.ts`, `cards/diff.ts`, `chat/tools.ts`, `chat/cards.ts`, `extensions/chips.ts`, `rows/sources.ts`, `UsageAnswer`, `policy.{autoOff,rulesOff,modeOff,ensure}`, `activity/model.ts` `currentTurn`, `formatElapsed`.

---

## 4. Keep and restyle

| What | Becomes |
|---|---|
| Event projection, `#interruptedText`, retraction, provisional calls, pending bubbles by item id | unchanged; new item kinds `injected`, fields of 6 |
| Windowed list with measured heights | anchor restore, flat rows for opened work |
| Markdown stream, highlight, formulas, hidden characters, image guard (`monolith-fs` only), link dialog for every address | DS `CodeBlock`, `CodeText` |
| Tool facts: structured results, excerpts, patches, git chips, resources, PDF pages, web results, forked skills, denials | step details |
| Attachment pipeline (paste rules of Office, thumbnails, originals, documents) | dock and bubble |
| Slash model (groups, fuzzy match, recents, hidden commands), mention sources | `PickList` |
| Option stores, Fable rule, Ultracode gate, model catalog per account, policy off switches | menus of 2.10 |
| Queue controls (take back, send now), steer moves | rows of 2.11 |
| Cards model: option groups, scopes, guards, ask reasons, schema form, plan modes, drafts that survive switches | new frames |
| Background: `session_background` after 2 s, settle rules | live line |
| Branch and lineage view, parents read-only | dividers |
| Trust gate, bypass opt-in, refusals, idle-chat stop of the same account | 2.7, 2.16 |
| Export, delete, rename, archive commands | menu |
| Reveal from Search and Agents, announcements, focus requests | same entry points |

---

## 5. Build, frontend

### 5.1 Models

```ts
// chat/turns.ts (pure)
export const LONG_TEXT = 800;
export type ViewRow =
  | { kind: 'user' | 'injected'; key; item; space: Space; branch: boolean }
  | { kind: 'work'; key; members: readonly string[]; word: WorkWord; open: boolean; opens: boolean }
  | { kind: 'step'; key; step: Step; first: boolean; last: boolean; level: 0 | 1 }
  | { kind: 'workText'; key; item: TextItem; first; last } | { kind: 'workEnd'; key; durationMs; tokens }
  | { kind: 'live'; key: 'live'; state: LiveState; open: boolean; movable: string | null }
  | { kind: 'agents'; key; agents: readonly string[] }
  | { kind: 'text'; key; item: TextItem; last: boolean }
  | { kind: 'foot'; key; turn: number; files: readonly TurnFile[]; answer: string | null }
  | { kind: 'record'; key; record: CardRecord } | { kind: 'line'; key; line: TurnLine }
  | { kind: 'divider'; key; text: DividerText };
export type Space = 'none' | 'joined' | 'list' | 'block';            // 0, 0, 8, 14 px above
export function viewRows(input: {
  items: readonly ChatItem[]; open: ReadonlySet<string>; hold: boolean;       // hold: keep the last turn unfolded
  card(requestId: string): CardEntry | undefined; running: boolean; live: LiveState | null;
  agentsAlive(callId: string): boolean; cache: TurnCache }): ViewRow[];
// changed files: turnFiles(...) of chat/turnFiles.ts (FE-1 moves it out of workspace/review.ts; CH-1 may fold it into steps)
export function rowOf(rows: readonly ViewRow[], key: string): string | null;  // 'user:…', 'turn:<seq>', a call, a card

// chat/live.ts: LiveState, liveState(facts), liveWords(state, now, t, cwd), RUN_IN_BACKGROUND_AFTER_MS
// chat/steps.ts: Step, stepsOf(items), stepWords(step, t, cwd), stepFacts, stepMark, stepDetails
// chat/records.ts: CardRecord, recordOf(entry, item)      chat/failure.ts: TurnLine, lineOf(failed, t)
// chat/menu.ts: chatMenu(chat, live, caps): MenuEntry[]   chat/queue.ts: queueRows, mergeDraft(draft, item)
// cards/decision.ts: cardTitle(request), cardLines(request, chat), alwaysGroups(request, policy), canKey(guard, settledAt, now)
```

`TurnCache`: rows of a finished turn by turn key, dropped when one of its cards, texts (retraction) or open keys changes.

### 5.2 Components

| File | Props | Notes |
|---|---|---|
| `components/ChatView.svelte` | `chat, visible` | header, transcript, dock; contexts (`provideChatPaths(chatId)` in `components/chat/paths.ts`, reused by AI-2) |
| `chat/header/{ChatHeader,ChatTitle,ChatMenu}.svelte` | `chat, session` | in `HeaderBar` |
| `chat/Transcript.svelte` | `session, chat, cwd, parents` | `VirtualList` over `viewRows` |
| `chat/rows/{UserBubble,InjectedMessage,WorkLine,StepRow,StepDetails,WorkText,LiveLine,AgentsLine,AnswerText,TurnFoot,ChangedFilesMenu,RecordRow,TurnLineRow,ChatDivider}.svelte` | row data | `StepRow` also serves the Agents panel's Steps |
| `chat/DiffBlock.svelte` | `path, rows, counts, cap?` | around DS `DiffRows` |
| `chat/dock/{ChatDock,ComposerBar,ComposerNotice,RefusalNotice,TodoLine,GoalLine,QueueList,ContextLeft}.svelte` | `session, chat, visible` | `ChatDock` decides 2.13, 2.14 |
| `composer/{PromptBox,ComposerRow,AttachButton,DraftFiles,SlashList,MentionList,ModelMenu,PermissionMenu,EffortMenu,ProjectMenu}.svelte` | | `PromptBox` keeps its prop names, `working` gone, `onStop` gone |
| `cards/{CardDock,PermissionCard,AlwaysMenu,QuestionCard,PlanCard,ElicitationCard,WorkflowBody,UnknownCard,ReasonInput}.svelte` | `entry, active` | `CardDock` owns order, keys, settle |
| `chat/plan/PlanDocument.svelte` | `tab, visible` | `TABS.doc` view for name `plan` |
| `components/NewChat.svelte` (from `Home`, `Composer`) | `tab, visible` | shell frame |
| `bypass/BypassDialog.svelte`, `chat/TrustDialog.svelte` | | DS `Dialog` |

### 5.3 Stores

- `sessions`: `parts.view` (new sub-store `SessionView`: `open: SvelteSet<string>`, `anchor`, `todoOpen`, `cardIndex`, `typedAt`, `lastSent: { text, attachments } | null`); `reveal(id, { seq, itemId, from })` (shell 6.1) opens the fold and scrolls; `stopWork(id)`; `retry` sends `lastSent.attachments`; `#send` keeps each attachment's own kind (bug N1); `#untitled` cuts at 80 as the core does, `title_from`.
- `cards`: `CardEntry.record`, `CardDraft { values, reason, own, step, planMode, feedback }`; `current(sessionId)`; `answer()` unchanged.
- `chatActions`: `branch(id, fromItem?)`, `archive(id, { stop })` with Undo, `exportMarkdown` with the notice, `openTerminal(id)`, `editQueued`, `removeQueued`; `askCompact` stays for CT-1.
- `home`: `projectId` and worktree pick in the draft, `accountPick` cleared when the project changes (accounts A9), start without text allowed.
- `terminals` store of shell: `chatTerminals: Map<SessionId, ShellId>`.

### 5.4 Interfaces asked of others

| From | What |
|---|---|
| shell | `HeaderBar`, `layout.openDoc`, `layout.openPanel('context', { tab })`, `notices.push(.., { action })`, `keymap.match(e, { chat })` with the actions of 2.20, `TABS.doc` by name, a terminal tab with `label` and `tag` |
| agents | `ui.openAgents(chatId, keys)`, `agentsWorking(session)`, `kTokens`, `stopWork` (whoever lands first writes it: first the turn, else the agents) |
| accounts | `AccountChip { sessionId }`, `DraftAccountChip { projectId, value, onpick }`, `resolveAccount`, `accounts.signInAgain`, `continue.undo(chat)`, the events behind `accountMove` |
| files | `openFile`, `openResolved`, `turnFiles`, `newUntitled` for "Save as Markdown" fallbacks |
| git | `NewWorktreeDialog { projectId, oncreated(worktree) }` without its "Start a chat" box here; worktrees per project |
| context | Log takes warnings, notices, evictions; Compact dialog |
| providers | `providers.of(id).capabilities`, `modeLabel`, `agentWord`, `programWord`, `ProgramLine`, `OutputTail`, `resume_command`, `turnFailed.subtype` values, `payload.toolKind` |
| settings | rows Chats over the keys of 6.6, Keyboard rows of 2.20, `settings_get_all` |

### 5.5 Strings, mocks, snapshots

`i18n/en/{chat,composer,cards,lifecycle,session,trust,bypass,home}.ts` rewritten (areas and prefixes stay; new prefixes `work.`, `live.`, `record.`, `line.`, `queue.`, `todo.` in `chat.ts`). Dev mocks: the `ref` world of shell gets the five drawn chats (a finished turn, a running one with agents, a waiting command, a limit, a moved chat) plus flags `chat-question`, `chat-plan`, `chat-elicitation`, `chat-diff-card`, `chat-mcp-card`, `chat-guard`, `chat-queue`, `chat-todos`, `chat-context-low`, `chat-failed:<cause>`, `chat-archived`, `chat-terminal`, `chat-long` (2,000 steps). Scenes `scripts/ui/chat.mjs`: `ref:{new,work,dec,limit,moved}` with `sizes.mjs`, and one per flag, opened work, every picker, `/` with and without matches, chat menu, link dialog, narrow 360, both themes. Attributes: `data-work`, `data-step`, `data-live`, `data-agents-line`, `data-changed-files`, `data-record`, `data-turn-line`, `data-card`, `data-card-allow`, `data-card-deny`, `data-always`, `data-queue-row`, `data-todo-line`, `data-context-left`, `data-dock`, `data-chip`.

### 5.6 Tests

`turns.test.ts` (fold rules: long text, records split, agents alive, stopped turn, mid-turn message, CLI-started turn, thinking only, quiet steps, merge keeps open, hold while not at the end, cache), `steps.test.ts` (words per kind, groups, marks, answers), `live.test.ts`, `failure.test.ts` (every cause, no error text as answer), `records.test.ts`, `menu.test.ts`, `decision.test.ts` (titles, lines, always groups, managed rules, guard), `CardDock` component tests (keys only in the column, settle, Esc does nothing, reason goes with Deny, Ctrl+. with a card, order and paging, focus back), `QuestionCard` (own words with Answer, several questions, Skip), `PlanCard` (feedback with both buttons, failure keeps it), `PromptBox` (Send and Stop together, Esc with an open empty list, IME, queue edit), `queue`, `home` (account per project, files only, refused start keeps text and files), `reveal`, path menu, `c5` scan over the new files, `areas`. The old row, notice, refusal and header tests go with their components.

---

## 6. Build, backend

### 6.1 Answer records

`crates/monolith-core/src/interaction.rs`:

```rust
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum AnswerRecord {
    Permission { outcome: PermissionOutcome, rule: Option<String>, scope: Option<String>, note: Option<String> },
    Question { answers: Vec<QuestionAnswer>, skipped: bool, note: Option<String> },
    Plan { approved: bool, mode: Option<String>, note: Option<String> },
    Elicitation { outcome: ElicitationOutcome, server: String },
}
pub struct QuestionAnswer { pub question: String, pub header: Option<String>, pub chosen: Vec<ChosenAnswer> }
pub struct ChosenAnswer { pub text: String, pub own: bool }
// PermissionOutcome: allowOnce | allowSession | allowAlways | deny; ElicitationOutcome: accepted | opened | declined | cancelled
```

`mapper::answer_record(&PendingInteraction, &InteractionAnswer) -> Option<AnswerRecord>` (`crates/monolith-adapter-claude/src/mapper.rs`, beside `answer_body:1000`), called in `structured/interactions.rs` before `InteractionAnswered` (:478) and added to its payload as `record`. Texts through `clean_text`, 2,000 characters each, 10 questions, 20 chosen; form values of an elicitation never. The Codex adapter builds the same type. Persistence unchanged (the event is stored already); export (`sessions/export.rs`) writes questions with their answers and denials with their reasons. No secret reaches a log: nothing is traced but the kind.

### 6.2 Failures and limits

- `stream/assistant.rs`: a message with `error` sets `apiError: "<code>"` on its `AgentText` events; the `assistantError` warning of the same turn carries `folded: true` (Log only).
- `stream/result.rs`: `turnFailed` gains `cause: "limit" | "auth" | "overloaded" | "contextFull" | "modelNotFound" | "sandbox" | "network" | "refused" | "maxTurns" | "budget" | "start" | "exit" | "other"` and `limit: { resetsAt: i64 ms | null, window: string | null } | null`. `subtype` stays the provider's own word; the subtypes of `providers-codex.md` 5.4 (`not_signed_in`, `context_full`, `model_not_found`, `sandbox`, `overloaded`, `refused`, `conversation_gone`) and the `limit` field map to the same causes. `cause = start` also for a refused start and `continueFailed`.
- Claude: `limit` when the turn's latest `rate_limit_event` was `rejected` (its reset and `rateLimitType` fill `limit`; credits: window `credits`), the assistant error was `rate_limit` or `billing_error`, or `api_error_status` is 429; `auth` for 401, 403, `authentication_failed`; `overloaded` for 529, `overloaded_error`; `contextFull`, `modelNotFound` from the assistant error's code; `maxTurns`, `budget` from `error_max_turns`, `error_max_budget_usd`; `network` for `api_error` without a status. The mapper keeps the last `rejected` event of the turn and clears it at the next `allowed` or turn start.
- UI: a text with `apiError` is not an answer; when no failure line follows within the turn it shows as `Notice`. Events without `cause` (older ones) derive it from `subtype`.
- Tests: `result.rs` (429 with and without the event, 401, 529, max turns, interrupted turns untouched, two windows), `assistant.rs`, fake-claude prompt words `limit-hit`, `limit-hit-weekly`, `auth-error`, `overloaded`, `conformance.rs` updated.

### 6.3 Messages from outside

`userMessage { injected: true, origin }` already stored: parser `events/conversation.ts` gets `injected`, timeline item `InjectedItem { key, ts, text, origin }`. No Rust change.

### 6.4 Open in terminal (void, plan R29: nothing of this section is built; the old `session_terminal_command` and its dialog are deleted)

New module `src-tauri/chat_terminal.rs` (outside `sessions/`; the source scan of `shells/tests.rs:143` stays true and gains this file as the only bridge, with a test that it never writes to a PTY).

- Provider trait (kit of `providers-codex.md`) `resume_command(&Session, &Profile) -> Result<CommandSpec, Error>` with `CommandSpec { program: PathBuf (absolute, the resolved CLI), args, env: Vec<(String, String)>, cwd }`; it replaces `terminal_lines` and `session_terminal_command`. Claude: `--resume <vendor session id>`, env = the user's default block (`shell_env`) with `TERM_PROGRAM=Monolith` and the account's config folder variable (as `accounts.rs:356` writes it today, default login: unset) and the folder's `ToolEnv` of `git-profiles.md` 6.14, as a chat gets it; no other additions. Codex: `resume <id>` with its account's `CODEX_HOME` (`providers-codex.md` 6.6).
- `session_open_terminal(sessionId, stopFirst: bool, cols: u16, rows: u16, output: Channel<TerminalBytes>, events: Channel<ShellEvent>) -> ShellInfo`. Order: trust gate, gate and sign-in checks of a launch, `stopFirst` ends the chat's process (else `chatWorking`), `SessionLocks.acquire(profile, conversations)`, `ShellHost::open_program` with `kind: ShellKind::Chat`, `label`, `tag = sessionId` and `on_exit: Option<Box<dyn FnOnce(Option<u32>) + Send>>` (new fields), guard kept until the exit, then event `other` `chatTerminal { open: true|false, at }` on the chat (stored; the divider of 2.14).
- Errors: `notStarted`, `chatWorking`, `worktreeRemoved`, `trustRequired`, `cliMissing`, `belowGate`, `notSignedIn`, `conversationOpen`, `tooManyShells`, `devCdpActive`, `spawnFailed`, `notAvailable`.
- `shells_list` carries `label` and `tag`; `session_send` and `session_start` of a locked chat answer `conversationOpen` with `terminal: true`. The app's exit ends it like every shell (job).
- Guard list of `user_actions_come_only_from_click_handlers` gains the handler. ADR: "A chat may be opened in its CLI's own terminal" (amends ADR 0008, 0012 notes).

### 6.5 Archive

- `session_archive(sessionId, archived, stop: bool)`: with work running and `stop = false` refuses `chatWorking` (its message names what runs: `turn`, `background`, `watcher`, `schedule`, `cliBusy`; `CommandError` carries no list); with `stop = true` stops first, like Delete. The dialog's list is the window's own (`chat/menu.ts` `refusedWork`: the turn, each agent and command, watchers, wakeups and crons), or one row that says work runs when the window knows none of it.
- Void (plan R29), not built: `archive.rs`: `due(now, days, rows) -> Vec<SessionId>` (pure): not archived, last event (else creation) older than `days`, no process, no open card, no terminal, not in the strip (`sessions_keep(ids)`, sent whenever the strip changes). Runs 30 s after start and every 24 h by the wall clock, at most 200 per run; event `sessions-archived { ids, first }`; Undo = `sessions_unarchive(ids)`. Never deletes, never stops.

### 6.6 Settings

`SettingKey` loses `chat.showCostEstimate` (a stored value is never read again, plan R20) and gains `chat.defaultPermission` (`"default" | "acceptEdits" | "plan" | "auto"`, default `"default"`, never bypass), `chat.checklist` (bool, default true, for all accounts: `adapter.set_checklist(bool)` from each chat's next start). `chat.thinkingSummaries` exists (off as drawn, stored values win). The rows are AS-1's. `session_start` refuses `bypassPermissions` as today.

### 6.7 Worktree trust

`trust.rs` ([ADR 0038](../../adr/0038-a-worktree-inherits-its-projects-trust-only-on-an-equal-fingerprint.md)): every trust record keeps the folder's portable fingerprint (its trust items hashed without the folder's path). A worktree whose portable fingerprint equals the one recorded with its project's trust, with nothing blocking, inherits it (`inherits`): the chat starts and the worktree's own record is written with its own fingerprint. Anything different asks. No record is written without a click of the user on a trust dialog. Test `a_worktree_inherits_the_trust_only_on_an_equal_fingerprint`: equal, one hook more, one setting changed, project not trusted.

### 6.8 Tests

`runtime-tests`: `structured_cards.rs` (records for every option kind, own words, notes, caps, elicitation without values; no test of events in an earlier shape, plan R20), `structured_actions.rs` (archive with stop, `chatWorking` with its work in the message), `sessions/mod.rs` guard list (no `archive.rs` and no `chat_terminal.rs`: plan R29), `ipc/acl_commands.rs`, `settings.rs`, `trust.rs`.

---

## 7. Shared files, interfaces, order

### 7.1 Hot spots

| File | Also touched by | Rule |
|---|---|---|
| `components/ChatView.svelte`, `chat/timeline.svelte.ts`, `chat/events/*` | agents (tokens, item fields), context (parsers) | CH-1 owns the structure; others add small hunks |
| `stores/sessions.svelte.ts`, `stores/index.ts`, `stores/ui.svelte.ts` | shell, agents, context | each in its block |
| `chat/composer.ts`, `keys/*`, `stores/keymap.svelte.ts` | shell | Ctrl+J and Esc leave the composer with CH-3 |
| `components/cards/*` | context ("View rules…"), providers (tool names) | CH-2 |
| `components/workspace/*`, `workspace/open.ts` | files, git | `mode` argument |
| `components/accounts/*`, `components/composer/*Account*` | accounts (AS-2) | AS-2 gives the two chips and `resolveAccount`, CH-3 builds New chat; the old chips go when the new ones exist |
| `i18n/en/{chat,composer,cards,lifecycle,session,trust,bypass,home,activity}.ts`, `c5.test.ts`, `slots/slots.test.ts` | all | |
| `src-tauri/{ipc,settings,lib}.rs`, `ipc/acl_commands.rs`, `lib/ipc/bindings.ts` | all Rust areas | append in own block, regenerate at merge |
| `crates/monolith-adapter-claude/src/{mapper,structured/interactions,stream/result,stream/assistant,locks}.rs`, `crates/monolith-core/src/{interaction,events}.rs` | providers (kit extraction), accounts (AS-3, `result.rs`), agents, context | after PC-1; AS-3 and CT-1 touch some of the same files, one owner at a time |
| `src-tauri/shells/mod.rs` | shell SH-4, Git profiles (`tool_env`) | `ShellKind::Chat`, `on_exit`, `label`, `tag` |
| `scripts/ui/chat.mjs`, `dev/mocks/{reference,chat,cards,rows}.ts` | shell | own files |
| `docs/design/{chat-structured,ui-sessions,worktrees,attention}.md`, ADR 0008, 0011, 0012 | lead | with the package |

### 7.2 Order

DS-1 to DS-3, SH-1, SH-2, PC-1 (it moves the adapter's files, so every Rust half below starts after it) and AI-1 first. Then **CH-1** (transcript, `ChatDock` and `ChatHeader` as thin shells around the old composer, card and menu) and **CH-4** (header, menu, Rust) in parallel; **CH-2** and **CH-3** after CH-1, in parallel (they share only `ChatDock`, whose contract is 2.13 and 2.14: one child at a time, dock parts above it). CH-4's archive notice needs SH-3. The account chips, `NewWorktreeDialog`, `turnFiles`, `webu`, the provider store and the plan's `doc` tab have fallbacks until their areas land: the old chip, no worktree rows, a plain list from the items, the old dialog, Claude's values, a dialog for the plan. AS-3 follows CH-1 (its divider is an item of the timeline).

### 7.3 Differences from the siblings

| With | Difference | Why |
|---|---|---|
| `design-system.md` 2.11 | Copy stands in the last answer's foot | H19 |
| `git.md` 7 | "Changed files" opens the file's diff (one) or a list of this turn's files, not the Changes panel | The mock's action opens the diff, and `files-editor.md` 2.10 says the same; the panel shows the repository, not the turn |
| `git.md` 2.9 | `NewWorktreeDialog`, opened when "New worktree" is picked in the project menu, has no "Start a chat" box and returns the worktree; today's `CreateWorktreeDialog` goes | One dialog for one action; picked first, the chip shows what Send will use |
| `providers-codex.md` 3 | The credits question of Claude's Fable stays as a `ConfirmDialog` asked once per chat, keyed on the catalog entry, not on a name | It spends money; a muted line does not ask |
| `providers-codex.md` 5.4, 5.5 | `payload.toolKind` titles and scope words are taken from there; its new `turnFailed.subtype` words map to `cause`, which is what the UI reads | One key for every provider, the subtype stays for the log |
| `providers-codex.md` 6.2, 6.6 | `resume_command -> CommandSpec` in place of `terminal_lines` and of the copied text of `session_terminal_command` | 6.4: the item opens the terminal |
| `providers-codex.md` 2.3 | `chat.defaults.<provider>` holds model and effort, the mode starts from `chat.defaultPermission` | Settings draws the mode (A21) |
| `providers-codex.md` 2.8 | Stop answers to a hung process with "Stop now" for every provider after 8 s; the shared-process question is Codex's | One button, one rule |
| `agents-inbox.md` 3 | `StopConfirm` goes completely; `backgroundWork` stops on its own click | Its sentence already names what ends |
| `agents-inbox.md` 5.1 | The Agents panel's Steps use the transcript's `StepRow` with its own order and names | One row, two lists |
| `context-tools.md` 6.4 | `toolsRestart` is one of three codes the transcript shows | Approvals are asked again |
| `context-tools.md` 4 | The Compact dialog moves there; nothing in the chat opens it | One place |
| `shell.md` 2.14 | Deny does not act while another text field in the column holds text | A mistyped chord would lose the text's meaning |

---

## 8. Work packages

### CH-1 Transcript (XL; Rust: small)
- Scope: 2.0, 2.4 to 2.8, 2.17, 2.19, 2.21, 2.22; 5.1 (turns, live, steps, records, failure), transcript half of 5.2, 5.3 `view`, `reveal`, `stopWork`; 6.2, 6.3; `provideChatPaths`; the list's anchor; removals of rows, activity line, notes, TurnFooter, plan and todos tabs of the panel folder, cost setting; `ChatDock` and `ChatHeader` shells.
- Files: `chat/{turns,live,steps,records,failure}.ts`, `components/chat/{Transcript,DiffBlock}.svelte`, `components/chat/rows/*`, `components/ChatView.svelte`, `components/markdown/*`, `chat/timeline.svelte.ts`, `chat/events/*`, `crates/monolith-adapter-claude/src/stream/{result,assistant}.rs`, `settings.rs`, mocks and `scripts/ui/chat.mjs`.
- Accept: `ref:work|limit|moved` (moved with AS-3's event or its mock) pass `sizes.mjs` (1 px) in both themes and match the pictures; a turn with 300 steps shows one line and opens without a frame over 16 ms; texts of 800+ characters, records and dividers never fold; a fold never moves what is read (test with the view scrolled up); no error sentence is shown as an answer and a limit shows exactly one line with the CLI's time and no account action (c5 test); "Started agents" opens the panel on the agent; reveal from Search and Agents opens folds; old chats (events without records) render; nothing under 12 px, no raw `<button>` in `components/chat`; gate green.
- Depends on: DS-3, SH-2, AI-1 (tokens), PC-1 for the Rust half (FE-1 for `turnFiles`, else from the items).

### CH-2 Cards, records, plan (L; Rust: small)
- Scope: 2.13, 2.16 (bypass, trust restyle), 2.18, 2.19 (records), 6.1; `cards/decision.ts`, `CardDock` and its cards, `PlanDocument`, `QuestionCard`, removal of `InteractionCard` and bare keys.
- Files: `cards/*.ts`, `components/cards/*`, `components/chat/plan/*`, `components/bypass/BypassDialog.svelte`, `components/chat/TrustDialog.svelte`, `stores/cards.svelte.ts`, `chat/events/cards.ts`, `crates/monolith-core/src/interaction.rs`, `crates/monolith-adapter-claude/src/{mapper,structured/interactions}.rs`, `src-tauri/sessions/export.rs`.
- Accept: `ref:dec` and the flag scenes match; Esc on a card changes nothing and a running turn goes on; Ctrl+Enter in another tab, the browser or a terminal answers nothing; nothing answers within 700 ms; a question's own words arrive with Answer and stand in the transcript after a reload; feedback + Approve approves and sends the text; "Always allow…" saves the scope picked and "for everyone" asks once; a guard card opens on Deny and no key approves; a card while typing waits for the pause; elicitation values appear in no event, log or mock file (scan); records survive a restart; gate green.
- Depends on: CH-1 (dock), DS-3, PC-1 for the Rust half.

### CH-3 Composer, pickers, queue, New chat (L; Rust: small)
- Scope: 2.1, 2.9 to 2.12, 2.14 (bars except terminal), 2.11 checklist and goal, 5.2 composer half, 5.3 home and queue, 6.6, 6.7; removal of the old composers, chips, banners, worktree chip and dialog, branch dialog.
- Files: `components/composer/*`, `components/chat/dock/*`, `components/NewChat.svelte`, `chat/{composer,queue,menu}.ts`, `stores/{home,options,chatActions}.svelte.ts`, `settings.rs`, `trust.rs`, i18n.
- Accept: `ref:new` matches in both themes; Stop and Send stand together while a turn runs and a click queues; Esc in an open list with no match closes it and stops nothing; picking another project resolves the account again; a chat starts with files only; Edit of a queued message never drops text that was typed; retry sends the same files; every picker works with the keyboard, shows its loading and failed state, and a refused pick shows the running value; every refusal of 2.7 is one line with at most one action and names no other account (c5 test); New chat never offers Bypass and a chat only behind the dialog; the context figure appears at 20 %; composer usable at 360 px; gate green.
- Depends on: CH-1 (dock), DS-3, AS-2's draft chip (fallback until then), GT-2's worktree dialog (no worktree rows until then).

### CH-4 Header, menu, archive (L; Rust; plan R29)
- Scope: 2.2, 2.3, 2.15 (manual archive only), `webu` callers and path menu of 2.8, 6.5 (`session_archive` only), `chat/menu.ts`, `ChatHeader`, `ChatMenu`, removal of the tab's chat menu; deletion of everything plan R29 lists (the terminal teaser and any open-in-terminal or automatic-archive code, key, row, string, binding, mock or test already in the tree). The refusal notices of 2.7 are CH-3's.
- Files: `components/chat/header/*`, `components/chat/dock/ComposerBar.svelte`, `chat/menu.ts`, `stores/{chatActions,sessions}.svelte.ts`, `src-tauri/{chat_terminal,archive,shells/mod,sessions/manage,settings}.rs`, `crates/monolith-adapter-claude` (resume command), `crates/runtime-tests/tests/chat_terminal.rs`, ADR.
- Accept: the menu has exactly the four items Rename, Branch, Export, Archive (archived: Rename, Export, Unarchive, Delete) and each works; Branch opens a chat on the click; Archive leaves New chat of the project, Undo opens the chat again, a working chat asks first; no chat is archived without the user's click; `git grep -i -E "open in (the )?terminal|terminalResume|archiveAfterDays|chat_terminal|resume_command|TerminalDialog|TerminalItem|terminal_command|sessions-archived"` finds nothing outside docs; `shells` source scan and the click-handler guard pass; gate green.
- Depends on: SH-2, DS-3, AS-1 (whose `chat.archiveAfterDays` key and row this package deletes).

---

## 9. Bugs and risks

### 9.1 Audit list, checked again

| Audit bug | Found at | Fixed by |
|---|---|---|
| Esc on a card stops the turn | `composer.ts:43` (interrupt while working), `PromptBox.svelte:218-224,244`, `ChatView.svelte:196-211`; the card takes keys only with the focus (`InteractionCard.svelte:290`, Esc hint :328) | CH-2, CH-3 (H5, H10) |
| An own answer equals a refusal | `cards/model.ts:194` (`carriesMessage` deny and cancel only), `:237`; chats have free text (`QUESTION_FREE_TEXT_VERIFIED`, "Other…" goes with Submit), hook forms still lose it | CH-2 |
| Plan feedback is lost | `cards/model.ts:194,237`, `InteractionCard` `approvePlan` | CH-2 |
| The answer is not recorded | `InteractionCard.svelte:231,410`; `events/cards.ts:29` keeps `optionId` only; the core sends `{ requestId, optionId, handedBack, denied }` (`structured/interactions.rs:478`); the picked scope is lost on replay too | CH-2 (6.1) |
| Esc in an empty `/` menu stops the agent | `PromptBox.svelte:220-221`: the menu counts as open only with matches, same for `@` | CH-3 |
| No Send while the agent works | `PromptBox.svelte:448` | CH-3 |
| A personal account follows into a work project | `Composer.svelte:59-66,122,188`, `home.svelte.ts:59,127,176` | CH-3 |
| Archive in one click, without undo | `ChatRow.svelte:127` | CH-4, SH-3 |
| Dead items | `ContinueAccountItem:19`, `AccountChip:87` | CH-3, accounts |
| Active tab invisible in Fog, hidden waiting chat, "Background" twice, Git silent, ghost account | other areas | |

### 9.2 Found here

| # | Where | Problem |
|---|---|---|
| N1 | `stores/sessions.svelte.ts:525` | Every attachment of an own message is shown as an image until the replay (`kind: 'image'`) |
| N2 | `Composer.svelte:89`, `home.svelte.ts:202` | A chat cannot start with files only, a running one can send them |
| N3 | `chatActions.svelte.ts:317` | Take back drops the queued text when the composer is not empty, its files always |
| N4 | `stores/sessions.svelte.ts:772-775` | Retry of a message with files does not send; the text returns, the files are gone |
| N5 | `stream/assistant.rs:90` with `chat/timeline` | A limit shows three times: the CLI's sentence as an answer, a warning row, a failed row |
| N6 | `sessions.svelte.ts:983` against `sessions/lifecycle.rs:83` | Title cut differs (`…` only in the core) |
| N7 | `composer.ts:42` | Ctrl+J is a new line and, in the new table, "next chat that needs you" |
| N8 | `cards/model.ts:394` | Bare Enter and 1-4 approve as soon as the card has the focus; with the card in place of the composer that is the resting place |
| N9 | `InteractionCard.svelte:275-281` | After an approved plan `setPermissionMode` does nothing when another control is pending (`options.svelte.ts` `#change` returns null): the mode silently stays |
| N10 | `TailRow.svelte` exited | "Claude Code is not running" under every idle chat |
| N11 | `timeline.svelte.ts` | `userMessage` with `injected` is not parsed (announced in `activity.md`) |
| N12 | `NoteRow.svelte`, `chat/events` | `turnFailed.apiErrorStatus` is sent and never read: a limit, an overload and a signed-out account all read "The turn stopped." with the raw sentence |
| N13 | `PromptBox.svelte:131` | The box takes the focus when a chat opens, also while a dialog or a rename is open |

### 9.3 Risks

- **Hidden work.** Folding can hide the only useful part. Guards: long texts, records and notes never fold, opened lines stay open, "Changed files" and Copy stay; a user test on real chats decides `LONG_TEXT`.
- **Wrong "apiError" text**: an assistant text flagged as an error but followed by a good answer would vanish; it shows as a notice whenever the turn ends without a failure line (tested).
- **Anchor**: the fold at a turn's end moves heights above the view; the list's anchor and the hold rule must be tested with images, streaming text and a resized window, not only with rows.
- **Keys**: Ctrl+Enter answers from the chat column; every other place (editor, terminal, browser, commit box, dialogs) must stay untouched. One test per place; the engine refuses the chord (`browser.md` 6.4).
- **Card in place of the composer**: a user typing while a card appears keeps his text and loses no keys; the 4 s wait must not delay the Inbox, marks and notifications (they come from the store).
- **Open in terminal**: void (plan R29). Was: `--resume` of a conversation made by `-p` must be proven with the fake and once by the user with a real account; the lock must hold when the CLI crashes (job object, `on_exit` from the PTY, sweep at start); a conversation opened twice would corrupt it.
- **Records** carry the user's own words into the event log and the export; that is what "stays in the transcript" means, the export dialog says the file holds them.
- **Parallel edits** of `mapper.rs`, `interactions.rs`, `stream/*` with the provider kit extraction: PC-1 moves the files first, 6.1 and 6.2 land on top; a frontend half may start on mocks.
- **`ui-snapshot`** finds controls by words; every scene of this area changes its words, so CH-1 lands with the new `scripts/ui/chat.mjs` and the old scenes are deleted in the same commit.

---

## 10. Open questions, with the default this spec builds

1. Esc no longer stops a turn (the CLI's own habit). Default: Esc closes lists only, Stop is Ctrl+. and the button; Escape is not a bindable key in the shell's keymap.
2. Does a new worktree with byte-identical trust items inherit the project's trust? Default: yes, only on an equal fingerprint; anything else asks.
3. Void (plan R29). Was: after "Open in terminal" the transcript has a gap. Default: the divider says so, nothing is read back from the CLI's files.
4. Which intermediate texts stay visible after a turn. Default: 800 characters or more; the number is one constant, checked on real chats after a week of use.
5. A new worktree for New chat is made at the pick (Git's dialog) and stays when the chat is never sent. Default: yes; Git refs, Worktrees removes it.
6. The credits question for models billed to usage credits (`providers-codex.md` wants a muted line only). Default: asked once per chat in a dialog, as today.
7. Decided by the user (plan R29): no automatic archive.
