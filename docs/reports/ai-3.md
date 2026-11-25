# AI-3 Inbox and marks

Branch `task/ai-3` (slot s12): `task/ai-2` ae3db966 (with CH-1 and SH-2), then `task/sh-2` 66944bab and `main` 523bbb63 (AS-1, GT-1b) merged. Spec: [agents-inbox.md](../design/redesign/agents-inbox.md) 2.3, 2.4, 2.8, 3, 5, 8 (AI-3); [shell.md](../design/redesign/shell.md) 2.7.

## Built

- **Inbox page** (`components/inbox/InboxView.svelte`). Needs you: `needRows`, one row per waiting chat, longest wait first (the same list as the side bar's number, the taskbar's and Ctrl+J). Line 1 is `askText`, the whole text is the tooltip, hidden characters show as tokens; then the chat title and the account. A click opens the chat at its card. Running: `runRows`, one row per chat whose mark is working, in the side bar's order, with project and tokens, and its top-level agents on the tree line. A click opens the chat, or the chat with that agent in the Agents panel. Both groups always show, with loading, error (Try again) and empty rows; a reload spins in the label row. Up, Down and Enter move along all rows.
- **Stop all** (`attention/inbox.ts` `stopTargets`, `sessions.stopAllRunning`, AI-2's `StopAllDialog` with the project). It asks first with each running turn and each agent; on the click it interrupts each turn, then stops each agent, children first. Commands, watchers and schedules run on. A turn whose interrupt would end background commands (a process without `perTaskStopAffordance`) is kept, counted as refused and given a reason.
- **What a chat asks** (`agents/words.ts` `askText`, `askCommand`): every case of 2.3. A command is cut at ` -- `, a pipe or `&&` outside quotes, or at 60 characters (shell.md 2.7).
- **i18n** area `inbox.` in its own file, out of `app.ts`.
- **Removed:** `SessionStatus::Background` (never set) and its mappings in the core, the bindings and the UI; `is:background` and `cmd.filterBackground` (grep empty).
- **Checked, not rebuilt:** SH-1, SH-2 and AI-4 already had the marks (`chatMark` on rows, projects and tabs, the amber dot of a page that asks), the side bar's badge, Ctrl+J (the composer has no Ctrl+J), the palette's Inbox, Agents and Quit, and the removal of InboxButton and the status bar.
- **Mocks, scenes, docs:** the reference world's second question shares the header "Currency". `scripts/ui/inbox.mjs` adds `ref:inbox` sizes and the scenes `inbox-list|empty|loading|error|stop-all` (both themes), `inbox-stop-all-done`, `-keys`, `-agent` and `-idle-agent`. `attention.md` gains an Inbox section; `activity.md` and `ui-sessions.md` are updated.

## Checked

| What | Result |
|---|---|
| `scripts\check.ps1 -Fast` (after the last merge) | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 2210 and 92 passed |
| `cargo test -p monolith-core -p monolith-store -p monolith-desktop` | 42, 52 and 526 passed |
| `node --test scripts/*.test.mjs` | 79 passed |
| `cargo test -p monolith-desktop bindings` | up to date |
| New tests | `attention/inbox.test.ts` covers rows and their order, one row per chat, a chat in both states only once, the badge equal to the rows, Ctrl+J, every line 1 and command cut, and the stop targets. `components/inbox/inbox.dom.test.ts` covers clicks, keys, the three states, and Stop all: nothing written before the click, then turn, children, parent, no command; plus the kept turn. `c5.test.ts` covers the Running rows and the sources |
| Scenes over the mocks (Vite 1620) | `ref:inbox`, `ref-light:inbox` and all `inbox-*` pass (sizes, words, the badge and the taskbar told 2, the dev server and the schedule kept). `needs-you-next`, `start-failed`, `side-keys`, `tray-inbox`, `agents-list` and `agents-stop-all-done` pass too. I compared the pictures with the reference in both themes: same but the 1 px window border |
| Running app with fake-claude (1620, 9312) | A permission chat and an `agents bgshell` chat. Needs you shows "Run echo fake-claude?" and the badge says 1. Running shows the chat with 145k and two agents. The question listed 4 agents and no command. Afterwards nothing runs, both `npm run dev` still run, the cron stays and the 4 agents are stopped |

## Deviations

1. The card radius is 8, not 10 (R15). Loading and error rows show in both groups; Try again is only in the first.
2. "Two questions about currency": a header that all questions share goes into the sentence, lower-cased unless it is an acronym ("API keys" stays), up to ten words. Without a shared header it reads "Two questions". Above four questions the count is in digits. The reference mock's second header was "Halves", which made the drawn words impossible.
3. Line 1 names a file without its folders; the tooltip has the path, a fetch's whole address and a web search's query. MultiEdit reads as Edit, Task as Agent, and a call with no target as "Use <tool>?".
4. The Stop all question lists the agents of every depth, in the order they stop (children first, as AI-2's dialog does), and each running turn under its chat's title.
5. `SessionStatus::Background` was removed from the core, not only its UI (spec 9 found it dead).
6. Merge resolutions of AS-1 against CH-1 and AI-2:
   - TurnFooter, ChecklistSection and ChatsSection stay deleted;
   - the settings files are main's;
   - `openSettings('accounts' | 'commandLine')` in the transcript became `'aiAccounts' | 'about'`;
   - `ui-debt.json` keeps what both sides left;
   - the account checklist scene went.

## Not verified

- The real CLI. Screen readers, forced colours, 200 % scaling. A process without `perTaskStopAffordance`, live (unit test only).
- The live check: a person used this slot's dev window before my driver did. They added `E:\workspace\mc-rust` to the ai-3 data root and chatted there. The driver's two chats then ran in that project too. fake-claude wrote nothing there: the folder's files are unchanged.

## Follow-ups

- AI-2/CH-1: AS-1 made the checklist one setting in General. With ChecklistSection gone, the chat says nowhere that it is off or comes at the next start.
- AI-2/CH-1 merged with AS-1 here; their own merge of main should resolve the same way (deviation 6).
- The Inbox's Running group reads tokens only of chats this run attached; running chats are attached at start (SH-1), so none is missing today.
