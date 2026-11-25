# AS-1: Settings window, General, Appearance, Keyboard, About (report)

Date: 2026-11-25. Branch `task/as-1` on `main` (81b39d60, with DS-2, AI-4 and CT-2), with `task/sh-1` and `task/ds-3` (8da19137) merged; these two are not on main yet. Spec: [accounts-settings.md](../design/redesign/accounts-settings.md) 2.1-2.4, 2.9, 5.1, 5.3, 6.1, 6.10; agents-inbox.md 2.5-2.7; plan R13, R20, R21. How to add to it: [settings.md](../design/settings.md).

## What is built

- **Window** (`components/settings/`): `SettingsWindow`, `SettingsNav` (vertical tabs), `SettingsPage`, `MasterDetail`, `DetailHead`, `RowState`, `SettingLine/Switch/Choice`, `MemoryNote`. Opens where it was left or at a row (scrolled to, focused, lit); pages load on first use; one that breaks says so with "Try again". Registry `sections.ts`, ids `lib/settings/sections.ts`, Search's `SETTINGS_INDEX` in `lib/settings/index.ts`.
- **General** with `WindowRows`, `NotifyRows` over AI-4, Permissions (new chats start in it: `chat/startMode.ts`, the draft's pick ends with its chat), Thinking summaries (off until switched on), Checklist (one switch for every account). **Appearance**, **Keyboard** (`KeyRecorder`, conflict, Replace, Reset with Undo; `keymap.replace`, a choice that was not stored goes back). **About**: version, update check (only with a feed, only on a click), programs, folders, licences, problems.
- **Settings store**: one read (`settings_get_all`), typed `get`/`set`, changes of a key saved in order, a failed one goes back and says why. `stores/problems.svelte.ts` (strip, about, dev).
- **Core**: `settings.rs` (`ALL`, new keys, `hand_to_chats`), `programs.rs`, `updates.rs`, `open_data_folder`, `open_licenses`, `AppInfo.updateFeed/licenses`; `scripts/third-party.mjs` writes `THIRD-PARTY.txt` (crates, npm, fonts, viewer pages, console host), a bundle resource.
- **Quit dialog** of the design system's parts (R21).
- **Hosted** until their packages: AI accounts (AS-2), Projects, Editor and terminal (AS-4), Tools (the extension library, moved out of the account's row; CT-4), Permissions (CT-3), Browser (BR-4).
- **Removed** (grep empty): `SettingsDialog` and its section files, the old section ids, `chat.showCostEstimate` and the footer's cost, `profile_set_feature`, `ProfileFeatures`, `ChecklistSwitches`, `about.*` and most of `cli.*`, the nine reads at start. No migration (R20).
- **Fixed on the way:** a picked text file said "no longer there" in the editor (`FilesStore.rootOf`).

## How it was checked

| What | Result |
|---|---|
| `ref:set slook skeys sdata` in both themes beside the pictures | the same but for the deviations below |
| `settings-*` scenes (states in both themes, every section at 900 x 560 without sideways scroll, keys, Esc order, outside click, focus back, rebinding, link dialog, licences), `quit*`, the `ref:` and `ref-light:` four | 62 of 62 after the merge with DS-2; nine of them again after the last merges (CT-2, SH-1) |
| `account-*`, `library-open`, `library-options`, `design:select` in both themes | pass after the merge with DS-2; `design:gallery` fails there (follow-up 1) |
| the other `library-*`, `mcp-*`, `policy*`, `design:*` | passed before it, not run again |
| `settings.dom.test.ts` (every row of the index is on its page; no update request without a click), `rows.dom.test.ts`, store, problems, keymap, startMode tests | pass |
| `pnpm -C apps/desktop test` | 1960 vitest tests, 92 of the viewers |
| `cargo test -p monolith-desktop -p monolith-adapter-claude -p runtime-tests` | 859 passed, 0 failed, after the last merges |
| `check.ps1 -Fast`; `node --test scripts/*.test.mjs` | 8 passed, 0 failed, 0 skipped; 78 passed |
| Dev app with fake-claude (1580, 9308), before the last merges | five switches and Permissions of General, theme, size, font and a chord survive a restart of the process; the new chord acts, the old one does not; programs found (claude, git) and missing (gh, glab); licences open read-only; `app_update_check` refused under CDP |
| Production build, `check-dev-mocks.mjs`, before the last merges | no dev mock in it |

## Deviations

1. Git profiles is not in the menu until GP-3 (there is nothing to host); "Archive after", "Pull", "Fetch in the background" are not registered until their effect lands (spec 2.2). Their keys are in the core.
2. Permissions and Checklist are registered with their effects built here (spec: CH-3), so the rows work now.
3. No Codex row (R12); no "Choose a file" menu on programs (PC). `AccountSelect`, accounts rows: AS-2.
4. The update button shows only with `MONOLITH_UPDATE_FEED` (R13); the scene `ref:sdata` uses the mock flag `about-feed`.
5. Added to DS-3's parts: `CardList.note` (a line under a group's label), `Choice.font` (a name in its own face), `role="alert"` on a setting's error.
6. "Development build" stands on a line of its own under the notice.
7. The close button is called "Close Settings" (DS-3's `Window`). Mock flags are `about-…` (a colon means a value in the scenes' check).
8. A failed keymap save shows on the row that was changed, after Reset under the title.
9. gh and glab are asked with an empty settings folder of their own and their update checks off.
10. The message of the last merge commit was amended seconds after it was made; nothing had used it.

## Follow-ups

1. DS-3: after its merge of DS-2 `design:gallery` says `ctxm`, `changes`, `card`, `fold`, `card-settings`, `card-page`, `state-page`, `diff` are "not in the table" (its files, unchanged here).
2. GP-3 adds the Git profiles line (`components/settings/sections.ts`), CH-4 and GT-3 their rows (`lib/settings/general.ts`); SH-3 takes `stores/problems` and `SETTINGS_INDEX`.
3. CH-3: the composer says "Manual", Settings says "Ask first".

## Not verified

- An update feed over the network (no feed exists); the installer with `THIRD-PARTY.txt` (no NSIS build here); a real gh or glab; AltGr and the Keyboard Map of another layout; a real screen reader; high contrast.
- "Open" of the folders in Explorer and "Open when Windows starts" in the live app; `MasterDetail` and `DetailHead` with real data (tests and a fixture only).
- The Windows side of `window.*` and `notifications.*` (AI-4's own checks).
