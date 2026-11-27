# AI-3 Inbox and marks

Branch `task/ai-3` (slot s12): `task/ai-2` ae3db966 (with CH-1 and SH-2), then `task/sh-2` 66944bab and `main` 523bbb63 (AS-1, GT-1b) merged. Spec: [agents-inbox.md](../design/redesign/agents-inbox.md) 2.3, 2.4, 2.8, 3, 5, 8 (AI-3); [shell.md](../design/redesign/shell.md) 2.7.

## Built

- **Inbox page** (`components/inbox/InboxView.svelte`). Needs you: `needRows`, one row per waiting chat, longest wait first (the same list as the side bar's number, the taskbar's and Ctrl+J). Line 1 is `askText`, the whole text is the tooltip, hidden characters show as tokens; then the chat title and the account. A click opens the chat at its card. Running: `runRows`, one row per chat whose mark is working, in the side bar's order, with project and tokens, and its top-level agents on the tree line. A click opens the chat, or the chat with that agent in the Agents panel. Both groups always show, with loading, error (Try again) and empty rows; a reload spins in the label row. Up, Down and Enter move along all rows.
- **Stop all** (`attention/inbox.ts` `stopTargets`, `sessions.stopAllRunning`, AI-2's `StopAllDialog` with the project). It asks first with each running turn and each agent; on the click it interrupts each turn, then stops each agent, children first. Commands, watchers and schedules run on. Every process declares `perTaskStopAffordance`, so an interrupt ends only the turn.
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
| New tests | `attention/inbox.test.ts` covers rows and their order, one row per chat, a chat in both states only once, the badge equal to the rows, Ctrl+J, every line 1 and command cut, and the stop targets. `components/inbox/inbox.dom.test.ts` covers clicks, keys, the three states, and Stop all: nothing written before the click, then turn, children, parent, no command. `c5.test.ts` covers the Running rows and the sources |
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

## Early review, step 1

`task/ai-2` (first 09401565, then its newer tips d8e4cc16, with the review fixes and CH-1, and 8a3effbe) and `main` (a3a44263 with GT-3, then c41cdbf1 with GP-3) merged. Conflicts went to AI-2's side, which already held main up to 5314e26a and CH-1's resolutions, except where this package's own work stands: the Inbox's words stay in their own i18n area (`app.ts` no longer owns `inbox.`), the background status stays out of `chats.test.ts` and `activity.md`. The command palette, with its `is:background`, went on main with SH-3. No Rust, IPC or binding change of this package.

Adapted to what came:

- **Loading.** The shell now has no tabs while the window loads (shell.md 2.17), so the Inbox is never on screen before the first read: `inbox-loading` waited for a "Loading…" that cannot show. The scene now shows the Inbox's loading that can: after the chats did not load, Try again is busy until they come (new dev mock `reread-slow`, a read after the first never answers), as in the side bar. The label of Needs you spun beside that busy button; it spins now only for a read while the lists show.
- **Stop all** follows AI-2's fix of its panel: the question lists each chat's agents as the panel shows them (each before what it started), the Stops still go children first (`StopTarget.taskIds`), and an agent whose Stop went out or a turn whose interrupt or Stop is on its way is not asked again, so the button goes once all of it stops.
- **Focus** follows AI-2's other fix: a row that goes (a turn that ends, a card answered in its chat) hands the keyboard's focus to the row in its place, and "Stop all", once gone, to the first chat that works (`StopAllDialog` passes the Dialog's `focusBack` through).
- `inbox.mjs` in the app's Prettier style, as the other scene files on main; `attention.md` no longer names `background` among the live statuses.

Nothing of this package had waited for a dependency: the report's follow-ups were AI-2's and CH-1's (the Checklist setting's scene `activity-checklist-off` is AI-2's now).

| What | Result |
|---|---|
| `scripts\check.ps1 -Fast` (final tree) | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop bindings` | up to date |
| `cargo test -p monolith-core -p monolith-store -p monolith-desktop` | 46, 54 and 617 passed (before GP-3 came); after it `-p monolith-desktop git_profiles` 48 passed |
| `pnpm -C apps/desktop test` (final tree) | 2695 and 92 passed. One run before it timed out once in `chat.test.ts` highlighting (5.4 s under load; alone 23 of 23 pass) |
| `node --test scripts/*.test.mjs` | 79 passed |
| New tests | `attention/inbox.test.ts`: the panel's order and the Stops' order, what stops already left out. `inbox.dom.test.ts`: Try again busy without a second spinner, the label spinning for a read over shown lists, a second question without what stops, the focus after "Stop all" goes and after a row goes (both fail without the fix) |
| Scenes over the mocks (Vite 1550) | `ref:inbox`, `ref-light:inbox` and every `inbox-*` pass (the done scene now also checks the focus); `side-keys`, `needs-you-next`, `tray-inbox`, `start-failed`, `window-loading`, `agents-list`, `agents-stop-all`, `agents-stop-all-done` pass. Looked at beside the reference in both themes: the same but the 1 px window border |

Deviation (gone in review step 2): during "Try again" the rows kept "The chats did not load" and the button was busy; spec 2.3 reads `app.loading` before `app.chatsRead` as a "Loading…" row, which they say now.

Follow-ups:

- AI-2: `StopAllDialog` now takes `focusBack` (this branch). The panel's header "Stop all" also goes once all it asked about stops, so `AgentsStopAll` could pass it the same way.
- AI-2: home start never sets `loaded` (its report) is still open; the Inbox and the marks do not read it.

## Review, step 2

`main` 74d35b4e (FE-2) merged first. Conflicts: the shell registry (main's Files panel from `components/files/` beside AI-2's Agents panel from `components/agents/`; only `contextMark` is imported from `panels/marks`), `i18n/en/layout.ts` (neither the Files keys main moved out nor `layout.tab.openHint`, which the branch had dropped as unused), `ui-debt.json` (what both sides left: 96) and `scripts/ui/files.mjs` (both sides' imports). At the end `main` 9202139f (CH-1 landed) came too: it brought only `docs/STATUS.md`, as this branch held CH-1 through AI-2 (`ui-debt.json` stays 96).

| Finding | Verdict | What changed |
|---|---|---|
| Stop all's `keepsCommands` refusal is dead and its reason wrong | Confirmed | Removed with its i18n key and DOM test: every process declares `perTaskStopAffordance` (a constant the adapter asserts), so the interrupt ends only the turn. `grep keepsCommands` is empty |
| No "Loading…" row after a failed read | Confirmed | Both groups show the spinner row "Loading…" while `app.loading && !app.chatsRead` (spec 2.3). `inbox-loading` and the DOM test expect it |
| Focus drops to the page when the lists come after Try again | Confirmed; the cause was in the shell | AppShell followed the lists in an `$effect`, after the DOM update: one update had lists but no restored strip, so `ready()` was false and the strip and the centre threw their views away. `followLists` (`shell/start.ts`) now runs as `$effect.pre`, and the tabs are restored in the same update. The Inbox gives the focus of Try again to the first group's "Loading…", then to the first row, or to Try again when the read fails again, or to "No chat needs you". New `shell/centre.dom.test.ts` (fails with a plain `$effect`) and scene `inbox-read-again` |
| Two live alerts with the same words | Confirmed | The state primitives take `live` (false: no role; design-system.md updated). The second group's row is no live region |
| Card headline "Currency · Currency" | Confirmed | `cardHeadline` names each header once; cases in `cards.test.ts` |

Found on the way: a row that only moves in its keyed list loses the focus in Chromium and in jsdom (the reference world reorders Needs you once its cards are read, which took the focus off the first row right after Try again). The Inbox gives it back; DOM test "keeps the focus on a row that moves" fails without it.

| What | Result |
|---|---|
| `scripts\check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop bindings` | up to date |
| `pnpm -C apps/desktop test` | 2755 of 2757 passed in the full run. The two others pass alone: `lsp/e2e.test.ts` needed `cargo build -p fake-lsp` after the merge (main changed fake-lsp; 19 of 19), and `search.dom.test.ts` timed out under load (passes alone) |
| `node --test scripts/*.test.mjs` | 79 passed |
| Scenes over the mocks (Vite 1550) | `ref:inbox`, `ref-light:inbox`, every `inbox-*` (with the new `inbox-read-again`), `side-keys`, `needs-you-next`, `tray-inbox`, `start-failed`, `window-loading`, `ref:files`, `files-keys`, `find-esc` pass. The card opened from "Two questions about currency" reads "Question Currency" |

Deviation: the first group's "Loading…" and "No chat needs you" rows can hold the focus (`tabindex=-1`, the inset focus ring), so the focus of Try again stays in the Inbox.

## Integration on main 0291fb77

`main` 0291fb77 merged (AI-2 landed, with CH-4, BR-4, AS-3, GP-4, GT-4, FE-4 and GP-3 before it). Two conflicts:

- `i18n/en/app.ts`: BR-4 moved the link dialog's words out (`link.` is gone from the area), and this branch had moved the Inbox's to `i18n/en/inbox.ts`. The area keeps `app.`, `window.` and `common.` only.
- `ui-debt.json`: this branch had deleted nothing from the list, so main's 55 entries stand (`max` 55).

Adapted to what came: AI-2's panel, `StopAllDialog` with `focusBack`, the cards and the app store are as this branch had them (it held AI-2's tips). CH-4's archive (it stops the work first, after its own question) and AS-3's moves to another account (the chat list is read again, so a Needs you row shows the account the chat is in now) need nothing of the Inbox. Found on the way: the dev mock of a project's removal still counted a `background` status, which went with `SessionStatus::Background` here; its set of what runs now has the core's states as its type. No Rust or IPC change of this package; `bindings.ts` is up to date. Nothing of this package had waited for a dependency.

| What | Result |
|---|---|
| `scripts\check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-core -p monolith-store -p monolith-desktop` | 47, 55 and 659 passed (`bindings_are_up_to_date` among them) |
| `pnpm -C apps/desktop test` | 2964 and 93 passed |
| `node --test scripts/*.test.mjs` | 79 passed |
| Scenes over the mocks (Vite 1580) | `ref:inbox`, `ref-light:inbox`, every `inbox-*`, `window-loading`, `side-keys`, `needs-you-next`, `start-failed`, `tray-inbox` pass. `inbox-idle-agent` failed once while Vite re-optimized its dependencies (504 "Outdated Optimize Dep"), then passed. Looked at beside the reference in both themes and at the Stop all question: the same but the 1 px window border |

## Integration on main 8abc78f2

`main` 8abc78f2 merged (CH-2 landed). One conflict, in `dev/mocks/reference.ts`: CH-2 added the other cards "Review hook responses" may wait on (`hookCard` and its flags) just above "Invoice rounding". Both sides are kept: CH-2's cards and this branch's note on the currency question, whose shared header "Currency" the Inbox reads. `bindings.ts` merged on its own and is up to date. Neither package added a migration or an ADR.

Found on the way: CH-2 replaced the interaction card and its `data-card-status`, but the shell's `needs-you-next` scene (Ctrl+J and the Inbox's rows open a chat with the focus in its card) still waited for that attribute, so it failed on `main` too. It now looks for `[data-card-dock]`, the dock that holds the card a chat waits on.

The first full gate on 0291fb77 failed only in `cargo-test`: `monolith_relay-….exe` was gone before it ran ("never executed", os error 2), as br-4 and sh-3 report. `cargo test --workspace --no-run` built it again; the gate below passed on the merge.

| What | Result |
|---|---|
| `scripts\check.ps1` (full) | 12 passed, 0 failed, 0 skipped |
| `cargo test --workspace` (in the gate) | 2342 passed, `bindings_are_up_to_date` among them |
| `pnpm -C apps/desktop test` | 2997 and 93 passed |
| `node --test scripts/*.test.mjs` | 79 passed |
| Scenes over the mocks (Vite 1580) | `ref:inbox`, `ref-light:inbox`, every `inbox-*`, `needs-you-next`, `start-failed`, `side-keys`, `tray-inbox`, `window-loading`, `card-hidden`, `agents-list`, `agents-stop-all-done`, `ref:dec` and `ref-light:dec` pass. The first run met Vite re-optimizing and the gate rebuilding the viewers (blank pages); the rerun passed |

## Integration on main d7d296c4

`main` d7d296c4 merged (FE-3 landed). One conflict, in the header comment of `shell/start.ts`: FE-3 added the drafts that come back at the start (`drafts.reopen()` after `app.load()`), and this branch had moved the tabs' following of the lists there (`followLists`, run by the window as `$effect.pre`). The comment names both; the code merged on its own. `AppShell.svelte` keeps FE-3's `files.unsafe` alone (the untitled store is gone) beside `$effect.pre(followLists)`. `bindings.ts` merged on its own and is up to date. Neither package added a migration; FE-3's ADR 0035 is the only new one.

The drafts reopen their tabs while the tabs follow the lists: `file-restored`, `file-restored-untitled`, `file-untitled` and `quit-files` show the kept text back in its tab after the merge.

| What | Result |
|---|---|
| `scripts\check.ps1` (full) | 12 passed, 0 failed, 0 skipped |
| `cargo test --workspace` (in the gate) | 2355 passed, `bindings_are_up_to_date` among them |
| `pnpm -C apps/desktop test` (in the gate) | 3020 and 93 passed |
| `node --test scripts/*.test.mjs` (in the gate) | 79 passed |
| Scenes over a dev build (`--launch=build`) | `ref:inbox`, `ref-light:inbox`, every `inbox-*`, `needs-you-next`, `window-loading`, `start-failed`, `side-keys`, `tray-inbox`, `card-hidden`, `file-restored`, `file-restored-untitled`, `file-untitled`, `quit-files`: all get there; the only console line is the dev build's `history.replaceState` warning |
