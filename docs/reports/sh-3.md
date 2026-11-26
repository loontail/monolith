# SH-3: Search, notices, problems, first steps (report)

Date: 2026-11-25. Branch `task/sh-3` on `main` (b79d66a9, with SH-1 and GT-1a), `task/sh-2` (e09d11a6) and `task/as-1` (ce9e8d17) merged. Spec: [redesign/shell.md](../design/redesign/shell.md) 2.9, 2.11, 2.15, 2.16, 6.1, 8 (SH-3).

## What is built

- **`chats_search`** (`src-tauri/src/chats_search.rs`, ACL, bindings): every word as a word's start, each chat once with its best text, the snippet as parts that match or not, the event's `seq`, `itemId`, time and who wrote it; archived chats too. The store's `search` became `search_chats`: bm25 over the newest 3,000 matching texts, snippets only for the shown ones, and a prefix index of one and two letters (`0001_initial.sql`), so a word that is everywhere costs milliseconds.
- **Search** (`shell/SearchDialog`, `SearchList`, `lib/search/{all,messages.svelte}.ts`): `Dialog placement="top"` and `PickList`; scopes All, Chats, Files, Commands, Settings as chips (Tab, Shift+Tab, `>` is Commands, Ctrl+Shift+P); chats by title (archived last, "Archived"), with the message found in them as a second line, then chats only their messages find; files of the project in view, then of projects with a tab, with "Find “…” in files"; commands with their keys; `SETTINGS_INDEX`. Six rows each and "Show more"; empty: eight chats and New chat, Find a file, Git, Browser, Terminal. States: looking (spinner by the label), "Messages could not be searched" + Try again, the chats not read, a refused folder, "Nothing matches". The command palette and its filter words are gone.
- **Reveal** (`chat/reveal.ts`, `sessions.reveal`): the chat opens at the prompt or at the text of the turn, scrolled to the words, which are lit for 2 s (CSS highlight `search-hit`).
- **Notices** (`shell/Notices.svelte`, `shell/notices.ts`, `stores/notices.svelte.ts`): `NoticeCard`s over the side bar's line; without it at the foot of the centre (left 12, width 320), lifted over what carries `data-keep-clear` (composer, commit box, terminal). An info waits while the pointer or the focus is on it and while the window is hidden; errors stay; at most four, an error never gives way.
- **Undo of Archive** (`chatActions`): "Archived “<title>”" with Undo, which brings the chat back on screen where it was the open one.
- **Problems** (`stores/problems.svelte.ts`, `shell/ProblemStrip.svelte`): a strip per problem with its action (Open logs, Try again: reads again, or saves the settings that were not saved, `settings.retry()`), closed for this run until it goes and comes back; a database that did not open is one problem whoever says it; a core that never answered is the centre's "Monolith could not start" with Try again and Open logs. Words moved to `shell.problem.*`.
- **First steps** (`shell/FirstSteps.svelte` in New chat): program (missing, old, unusable), "Link an AI account", "Add a project", one action each; a thing that came is a check and its name; with the last one the card goes and the composer has the focus; the program is looked for again when the window has the focus.
- **Removed:** `CommandPalette.svelte`, `commandPalette.ts` and test, `Shortcut.svelte`, old `Notices.svelte`, `prerequisites.ts`, `matchesCommand`, `whileShown`, `Store::search`/`SearchHit`, words `palette.*`, `cmd.*`, `warning.*`, `home.step.*`, `settings.keys.undo` (now `ui.undo`). `git grep` finds none of them.

## How it was checked

| What | Result |
|---|---|
| `pnpm -C apps/desktop test` | 2082 and 92 pass (new: `search/all`, `search.dom`, `notices.dom` (2), `problems.dom`, `first.dom`, `reveal.dom`, store and C5 cases) |
| `cargo test -p monolith-store -p monolith-desktop` | 46 (1 ignored) and 434 pass, after the merge of main |
| `search_over_100_000_texts_is_fast` (ignored, run by hand) | 2,000 chats, 100,000 texts: every query 0.2-42 ms in a debug build (also `l`, `lo`, `t e s`) |
| `check.ps1 -Fast` after the merge of main | fmt, clippy, svelte-check, npm-licenses, gitleaks, scan-sensitive, plugin-validate pass; lint passed after a format fix of the merge (re-run alone) |
| Running app with fake-claude (1550, 9305, `Monolith-dev\sh-3`) | sign-in, a project, a chat; Archive (notice with Undo), Ctrl+K "zephyr anchor" finds the archived chat by its answer through the real `chats_search`, Enter opens it with the two words lit |
| 36 scenes over the mocks (`scripts/ui/search.mjs`), both themes, Vite on 1550 | all pass; the checked ones measure Search (640, top 96, field 48, scopes 40, rows 36/54, labels 28), walk it with keys, find an archived chat by a sentence of an old answer and light it, take an archive back, keep a notice clear of composer and terminal at 900 x 560, bring a dead core back, count the first steps (46 high). Looked at in Black and Fog |

### After the dependencies landed (main 32815627)

SH-2, AS-1, GT-1b, BR-2, BP-1 and GP-1 as they landed were merged (49d176cb). The branch had merged early versions of SH-2 and AS-1, so 24 files conflicted; they were merged three-way against the branch's own start (17e2d0f3), which left the real ones:

- **Problems of the app.** SH-2's `ProblemsStore` (with `problemsOf`, `APP_PROBLEMS`, `RUNTIME_PROBLEMS`, `ProblemAction` and AS-1's About card) is the one that stays. SH-3 brings to it its words (`shell.problem.*`, with main's `identityUnavailable`, `databaseUnavailable` and `devCliOverrideRefused`; `warning.*` is gone), a closed strip that shows again once what it says went and came back (`follow`, which does not count Settings hiding a setting's strip), every failed save as a strip of its own (`setting:<n>`), and its "Try again" that saves again (`ProblemAction` `save`, `settings.retry()`). A core that never answered stays the centre's "Monolith could not start". The tests are main's, moved to the new words, with these cases added.
- **Keyboard.** AS-1's "Shortcuts reset" line keeps its Undo, labelled with `ui.undo`; `settings.keys.undo` stays deleted.
- **Shell.** The + menu and `actions.ts` keep SH-2's states and focus rules beside Search's `openFound` and `worktreeOf`. `readAgain` is main's again: `AppShell` reads the settings and the keys once the core answers, so Search's extra `keymap.load()` went.
- **BR-2's browser menu** showed its keys through `Shortcut.svelte`, which this branch deleted; it uses `Keys` now.
- **Words.** `lifecycle.ts` takes main's Archive hint and adds only `archivedNotice`; the core's docs (`quit.rs`, `settings.rs`) and `projects.svelte.ts` name Search's commands, not the palette. `bindings.ts` was regenerated.

What waited for AS-1 and was finished now:

- **First steps** read Claude Code as Settings › About does (`programs.rs` after AS-1's review): an install that is new enough but cannot be started said "too old"; it now says why ("Claude Code cannot be used: …"), and a search that could not run says so too. For this, the core's `CliInfo` carries `problemCode`. The vendor's page is offered to the system browser only (`links.request(…, { pane: false })`): Monolith's browser refuses AI vendors' hosts. New scene `first-steps-unusable` (both themes).
- `ui-debt.json`: the deleted `Notices.svelte` and the now clean `Home.svelte` left the list (`scripts/ui-debt.test.mjs` failed on them).

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop test` | 2200 and 92 pass (a first run under load timed out once in `sections.test.ts` importing General; it passed alone and in the next full run) |
| `node --test scripts/*.test.mjs` | 79 pass |
| `cargo test -p monolith-store -p monolith-desktop` | 54 (1 ignored) and 528 (1 ignored) pass; the desktop crate again after the `CliInfo` change: 528 (1 ignored) pass |
| 41 scenes over the mocks, Vite on 1610 (`Monolith-dev\sh-3`) | the 37 of `search.mjs` (with `first-steps-unusable`), SH-2's `problems` and `problems-about`, AS-1's `settings-about-unusable`, `search-quit`: all pass, no console error. Looked at: Search empty, with text (Fog), commands, the archive notice with Undo and the undone archive, the strip of a setting with Try again, the dead core, About's problems, the first steps old and unusable |

## Deviations

1. "How to install" is one button to the vendor's page (behind the link dialog), not a menu: there is one provider (R12).
2. A chat found by its title and by a message is one row with the message as its second line (the spec lists them apart).
3. The first steps also say an old program by its version ("Claude Code 2.1.200, needs 2.1.330") and one that cannot be used by its reason; a long reason is cut and shown whole on hover (the design system's rule for cut text).
4. Two commits are grouped wrongly: 64b4bf6f (Undo) also deletes the old notices, `prerequisites.ts` and moves the problems test; fd86c564 (notices, problems) also holds the first steps. Not rewritten (CLAUDE.md).
5. `scripts/ui/shell.mjs` exports six helpers for the new scene file.
6. `CliInfo` (main's `runtime.rs`) has a new field, `problemCode`, for the first steps; SH-2's `ProblemAction` has a third action, `save`.

## Not verified

- A real screen reader; the notices over a live browser page (the engine does not start under CDP); notices, problems and first steps in the running app (mocks only).
- The running app after the merge of main 32815627 (mocks only this time); the first steps with a real Claude Code that cannot be started.
- The FTS prefix index on a user's large database (it grows about a third; measured on synthetic text only).

## After the review (2026-11-26)

Main (5f56bdff, with AS-4 and GP-2) was merged twice; AS-4 took `notices/slots.ts` and the language-server prompt away, so the stack has no cards above it any more, and `ui-debt.json` is the union less both sides' files (180).

Nine findings, all fixed:

- **Old hits under a new text.** `MessageFinder` keeps the text each answer of `chats_search` belongs to; `hits` and `failed` are only those of the text typed now. No old message row, no old passage under a title, no Enter that opens an old message, and "Nothing matches" once the core answered.
- **The focus after a pick.** A chat, a message, a file or a command that brings another tab closes Search without giving the focus back; once the view is there it goes to the chat's composer, the file's editor, else the tab in the strip (`shell/focus.ts` `focusInto`, waits up to 10 s while nothing has the focus). Esc and a click outside give it back as before. `Dialog` has `focusBack` for this; `openFound` says which tab it opened.
- **Find in files** stands in a Files group of its own after Settings when no file matches (with the spinner or the refusal it may have), never as a row of the group above.
- **The Files command** carries `filesPanel`: its row shows Ctrl Shift E and does what the chord does.
- **A core that never answered** has one Try again, the centre's: the side bar's list place stays empty.
- **Notices** (`Notices.svelte` `place: side | floating | window`, `notices.ts` `noticePlace`): one stack shows them at a time. In the side bar it takes at most 60 % of the list area, the rows above keep 30 px; floating it never reaches over the title bar; both scroll and keep the newest card in view. While Settings is open they stand at the foot of its page (width 320); over a dialog they float clear of its panel and ignore what is behind it, and where not even a card has room beside it (Search at 900 x 560) they wait unseen until it closes. Errors still never give way (spec 2.15).
- **The registry of what floats** (`overlays.svelte.ts`) lost a dialog that opened in the flush where a notice changed its place: an attachment read the reactive list as it was when the flush began and wrote it back without the dialog. It builds the list from a plain array now (own commit, test with `fixtures/Swapping.svelte`).
- **`problem-setting-light`** picks Black in Fog, so the refused save shows its strip; both variants are checked.

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `pnpm -C apps/desktop exec vitest run` | 175 files, 2260 tests pass (new: stale hits, Files group, focus after a pick (6), `focusBack`, Files command, side bar without a core, notices places, bounds, ten errors, waiting over a dialog, the registry) |
| `node --test scripts/*.test.mjs` | 79 pass |
| `cargo test -p monolith-desktop bindings` | pass, `bindings.ts` unchanged after the merges |
| 56 scenes over the mocks, Vite on 1610 | `search*`, `notices*`, `problem*`, `first-steps*`, `side*`, `settings-window`, `ref:work`, `ref:bare`, `ref:inbox`, `narrow`: all pass, no console error. New checked: `search-focus`, `search-find-row`, `notices-many`, `notices-many-bare`, `notices-settings`, `notices-dialog` (both themes), `notices-dialog-narrow`. Looked at: eight errors in the side bar and ten floating at 900 x 560, the notices in Settings and over Search, the dead core, the strip in Fog |

Deviations: notices over a dialog without room wait unseen, and an info among them may pass meanwhile; the stack in Settings stands at the foot of the page, not of the menu (the menu column is 196 px wide). Both are written into shell.md 2.15.

## Landing (2026-11-26)

Main 6f3a5dce merged in 08c0e181 (only `STATUS.md`), then main 93e93169 (FE-1) in 7b63a179. Four files conflicted:

- **Opening a file.** FE-1 deleted `openAt` and `openTarget`; its `openFile` (`workspace/open.ts`) is the one way to open a file, Search included (files-editor.md 5.1). It does all that Search's `openFound` did: a kept tab at the line, an HTML file without a line as a page, the file remembered for its project. So `openFound` is gone; Search and the + menu call `openFile`, and Search's `onopened` gets the tab it returns. FE-1's `editorFocus` and Search's `focusInto` both put the caret in that file's editor; whichever is first wins, the other then leaves it.
- **The tab's line.** A file tab has `reveal: { n, line }` now; Search's test reads it there.
- **Scenes.** `activeTab` in `scripts/ui/shell.mjs` stays exported for `search.mjs`, with main's selector (`[data-tab-strip]`; FE-1's file strip has tabs of its own).
- **`ui-debt.json`:** both sides' removals, `max` 140.

`bindings.ts` regenerated from the merged Rust code: unchanged against git's merge. Store migrations (0001, 0003-0007) and ADR numbers stay unique; `git grep -i` for the old name is empty.

| What | Result |
|---|---|
| `check.ps1` (full) on 7b63a179 | 12 passed, 0 failed, 0 skipped (1515 s) |
| `check.ps1` (full) on 08c0e181, before FE-1 | 12 passed (second run, see below) |
| `pnpm -C apps/desktop test` after the merge | 2492 and 92 pass |
| 54 scenes over the mocks, Vite on 1610 | `search*`, `plus*`, `first-steps*`, `notices*`, `problem*`, `problems*`: all pass. `search-focus` failed once in the first batch, while Vite was still optimising its dependencies and reloaded the page; it passed alone 4 of 4 times and in the next batch. Looked at: a file from Search opens as a kept tab with the caret in it |

**Test executables deleted outside the run.** The first full gate on 08c0e181 failed in `cargo-test` only because `monolith_git-….exe` was missing ("could not execute process … never executed", os error 2): every test executable the run had built, except the two of the desktop crate, was gone from `target\debug\deps`. Slots s1, s10, s11, s12, s13 and demo had lost theirs at the same time, the others had not, and Defender reported nothing, so something outside this slot removed them. `cargo test --workspace --no-run` built them again, and the next full gate passed; the count of executables stayed constant through both later runs.
