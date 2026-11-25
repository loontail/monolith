# AS-1: Settings window, General, Appearance, Keyboard, About (report)

Date: 2026-11-25. Branch `task/as-1` on `main` bfe83dc8 (DS-1 to DS-3, AI-4, CT-2, SH-1 and GT-1a landed). Spec: [accounts-settings.md](../design/redesign/accounts-settings.md) 2.1-2.4, 2.9, 5.1, 5.3, 6.1, 6.10; agents-inbox.md 2.5-2.7; plan R13, R20, R21. How to add to it: [settings.md](../design/settings.md).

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
| `account-*`, `library-open`, `library-options`, `design:select` in both themes | pass after the merge with DS-2; `design:gallery` failed there on DS-3's files of then, and passes on DS-3 as it landed |
| the other `library-*`, `mcp-*`, `policy*`, `design:*` | passed before it, not run again |
| `settings.dom.test.ts` (every row of the index is on its page; no update request without a click), `rows.dom.test.ts`, store, problems, keymap, startMode tests | pass |
| `pnpm -C apps/desktop test` | 1960 vitest tests, 92 of the viewers |
| `cargo test -p monolith-desktop -p monolith-adapter-claude -p runtime-tests` | 859 passed, 0 failed, after the last merges |
| `check.ps1 -Fast`; `node --test scripts/*.test.mjs` | 8 passed, 0 failed, 0 skipped; 78 passed |
| Dev app with fake-claude (1580, 9308), before the last merges | five switches and Permissions of General, theme, size, font and a chord survive a restart of the process; the new chord acts, the old one does not; programs found (claude, git) and missing (gh, glab); licences open read-only; `app_update_check` refused under CDP |
| Production build, `check-dev-mocks.mjs`, before the last merges | no dev mock in it |

### After SH-1, DS-3 and GT-1a landed

`main` bfe83dc8 merged. GT-1a had added `git.pull` and `git.backgroundFetch` too: they are one pair now, with GT-1a's words (a branch's own `branch.<name>.rebase` wins) and this branch's place in `ALL`; `scripts/ui/sizes.mjs` and `design.mjs` are DS-3's last. Bindings regenerated. Nothing of DS-3's review needed a change here (a control in a pressable row would throw in the scenes; none did). GT-1a builds no Pull and no background fetch yet (`git_op` answers `notBuilt`), so their rows stay unregistered (deviation 1).

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop` | 432 passed, 0 failed |
| `pnpm -C apps/desktop test` | 2003 vitest tests and 92 of the viewers pass |
| `node --test scripts/*.test.mjs` | 78 passed |
| `ref:set slook skeys sdata` and `ref-light:` (looked at beside the pictures), every `settings*` and `quit*` scene, `design:gallery` (`--launch=build`) | 63 of 63, no console error |
| `account*`, `library*`, `mcp*`, `policy*`, `limit-notice` over the hosted sections | 53 of 53 |

### After the review

`main` 664ff14d (BP-1) and 2aaf6e1b (GP-1) merged. Twelve findings; eleven fixed, one rejected.

- **Programs.** Claude Code that is new enough but that the launches cannot start (`--version` timed out, the environment could not be read, a refused override) was "too old" with "How to update". The adapter's `CliStatus` carries the code of its problem; `programs.rs` reads it: such an install is `failed`, "Not usable: <reason>"; a search that could not run is no "How to install"; a refused install says why under "Version unknown". The page of an AI vendor (Claude Code's) is offered to the system browser only (`ProgramRow.pane`, from the browser's `is_vendor_host`; `links.request(url, { pane })`): Monolith's browser refuses it, and opening it there closed Settings for nothing.
- **About.** The non-affiliation notice stands at all times (hard constraint 6); the update check's result has a line of its own. "Open the download page" takes the focus from the button it replaces; "Try again" of the programs hands it to the first program.
- **Settings store.** A read that failed is made again when the core answers (after a load or a "Try again"), and the keys are read with it; a change reads first, and while the settings cannot be read it is not saved and says why, so the keymap is never written from the defaults over the user's.
- **Keys of the core.** `SettingKey`, `ALL` and `as_str` come from one macro list: no key can be left out of `settings_get_all`.
- **Keyboard.** "Shortcuts reset" with Undo stands under the title until the next change, inside the window's focus trap (it was a corner notice the keyboard could not reach, gone after 6 s); Undo takes the focus from Reset and gives it back; a reset that was not stored offers no Undo. Replace and Cancel hand the focus to their row's keys.
- **Tools.** Loading until the accounts are known, "AI accounts could not be read" with "Try again" where they could not be (`AccountsStore.failed`), the empty state only for a list that was read. "Try again" of a `RowState` stays, busy, while it reads; "Open when Windows starts" hands the focus to its switch after it.
- **Page.** The scroller reaches 3 px into the window's head with 3 px of padding: a focus ring at the top is whole, nothing moved.
- **Composer.** Its autofocus call is untracked and not made behind a modal window or dialog: the focus no longer bounces between the hidden message box and Settings.
- **Scenes.** `settings-refused-light` renders in Fog (the refusing mock takes the look flags' own writes); new `settings-about-unusable` in both themes; `settings-rebind` resets and undoes with the keyboard and checks where the focus is.
- **Rejected:** "Monolith 0.1.0" without the title's tracking. design-system.md's type table gives `text-title` (17/1.3, 600, -0.01em) to "About name", and `monolith/ui-classes` refuses `tracking-*` in a component; the reference's 2.4 px come from an inline `font-size` of its own.

| What | Result |
|---|---|
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `cargo test -p monolith-desktop -p monolith-adapter-claude -p runtime-tests` | 983 passed, 0 failed after the merge of GP-1 (before it, `git::launcher`'s background-hook test failed once under load and passed alone) |
| `pnpm -C apps/desktop exec vitest run` | 2045 passed (the first run after the merge timed out once in `sections.test.ts`, which imports every page, on a cold transform cache; it passed alone and in the next full run) |
| `node --test scripts/*.test.mjs` | 78 passed |
| `ref:sdata`, `ref-light:sdata`, `ref:skeys`, `settings-refused(-light)`, `settings-rebind`, `settings-keys(-refused)`, `settings-about-*` (states, missing, offline, unusable, reading), `settings-link`, `settings-tools`, `settings-narrow-tools`, `settings-narrow-keyboard`, `settings-general` with `--focus` (`--launch=build`) | 20 of 20, no focus that cannot be seen, no console error |

### Integration on main ccfbb606 (BR-2 landed)

On `main` 838fa2db the full `check.ps1` passed 11 of 12 steps at once (lint took 1002 s on the shared machine). js-test failed once more because `sections.test.ts` ran past its 30 s timeout while it imported all ten pages in one test. It passed alone three times (5.7 s, 3.4 s, 2.5 s) and in a rerun of the step. The page imports are now one test per page, with the same assertions and a 30 s timeout for each import.

Then `main` 49cf3d2c (BR-2) and ccfbb606 (its STATUS line) were merged without a conflict. BR-2 brings the browser pane's own keys (find, zoom), which are not entries of the keymap. Its theme effect in `AppShell` reads `settings.theme` from the settings store of this branch. No migration or ADR number is taken twice. The regenerated bindings did not change. In the full `check.ps1`, 11 of 12 steps passed. cargo-test failed on `monolith-workspace`'s `cancel_stops_a_search_within_100_ms`, a timing test neither package touches: it took 151 ms under load. That test passed alone three times (2.3 ms, 0.9 ms, 12.6 ms), and a rerun of the step passed (84 test runs, none failed). It stays as it is.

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
10. The message of an earlier merge commit was amended seconds after it was made; nothing had used it. The message of the merge of `main` bfe83dc8 starts with a byte-order mark (a pipe of PowerShell); it was left as it is, not rewritten.
11. `ProgramRow` has `problem` and `pane`, and the state `failed` (spec 6.10 names four states): a found install that cannot be used for a reason other than its version needs words of its own.
12. "Shortcuts reset" with Undo is a line under the Keyboard title, not a notice in the corner (spec 2.4 says "notice"): the window's focus trap keeps the keyboard from the corner.
13. About's head has a third line for the update check's result; spec 2.9 lets the result replace the notice, which hard constraint 6 does not allow.

## Follow-ups

1. GP-3 adds the Git profiles line (`components/settings/sections.ts`); CH-4 ("Archive after") and the Git area (Pull, Fetch in the background, once `git_op` does them) their rows (`lib/settings/general.ts`); SH-3 takes `stores/problems` and `SETTINGS_INDEX`.
2. CH-3: the composer says "Manual", Settings says "Ask first".
3. GP-1 landed `monolith_git::Tools`, the finder spec 6.10 names for gh and glab. It needs a git that was found, so `programs.rs` keeps its own search for them (a computer without Git still has its GitHub CLI); taking `Tools` where git is there is for whoever changes the row next.
4. A link to an AI vendor's page from elsewhere (a chat's Markdown, a terminal) still offers "Open in Monolith", which the browser then refuses. Only the core knows the vendor list (`monolith_browser::policy`); the link dialog could ask it for every link.

## Not verified

- An update feed over the network (no feed exists); the installer with `THIRD-PARTY.txt` (no NSIS build here); a real gh or glab; AltGr and the Keyboard Map of another layout; a real screen reader; high contrast.
- "Open" of the folders in Explorer and "Open when Windows starts" in the live app; `MasterDetail` and `DetailHead` with real data (tests and a fixture only).
- The Windows side of `window.*` and `notifications.*` (AI-4's own checks).
