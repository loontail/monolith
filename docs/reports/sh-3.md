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

## Deviations

1. "How to install" is one button to the vendor's page (behind the link dialog), not a menu: there is one provider (R12).
2. A chat found by its title and by a message is one row with the message as its second line (the spec lists them apart).
3. The first steps also say an old or unusable program by its version ("Claude Code 2.1.200, needs 2.1.330").
4. Two commits are grouped wrongly: 64b4bf6f (Undo) also deletes the old notices, `prerequisites.ts` and moves the problems test; fd86c564 (notices, problems) also holds the first steps. Not rewritten (CLAUDE.md).
5. `scripts/ui/shell.mjs` exports six helpers for the new scene file.

## Not verified

- A real screen reader; the notices over a live browser page (the engine does not start under CDP); notices, problems and first steps in the running app (mocks only).
- The FTS prefix index on a user's large database (it grows about a third; measured on synthetic text only).
