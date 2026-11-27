# BR-4: beside the chat, Settings, the link dialog, focus (report)

Date: 2026-11-25. Branch `task/br-4` from `main` 49cf3d2, with `task/br-3` 0fd3676 and `task/gp-3` 010b091 (which holds `task/as-1`) merged, then `main` e4866d6 (AS-1 landed). Spec: [redesign/browser.md](../design/redesign/browser.md) 0.1, 2.9-2.12, 8 (BR-4); plan R10, R20, R27.

## Built

- **Settings › Browser** (`components/settings/browser/BrowserPage.svelte`, `SiteRules.svelte`, `sweb`): Search ("Search with" Ask, DuckDuckGo, Google, Bing), "Allowed to sites" over all profiles (a profile's mark only where several have answers, Forget hands its focus on), "Sends data to Microsoft" (SmartScreen with its second line, Protection lists; the choice changed last says when open pages keep the old one). Rows in Search's index.
- **Settings › Browser profiles**, a section of its own after Git profiles (icon `users`; `ProfilesPage.svelte`, `ProfileForm.svelte`): the drawn "Stay signed in" card, a row per profile (handle on hover and arrows, mark 24, name, "Default", the switch with its tooltip, menu Edit / Clear data… / Remove…), edit in place, Add profile; both questions (`ConfirmDialog`). "Manage profiles" opens it. Loading, unread ("Try again") and no-database states in each card. A refused write is said under its row (`Said` in the browser store), not in a notice.
- **Link dialog** (`LinkDialog.svelte` over `Dialog`, `stores/links.svelte.ts`, `webu`): "Open {host}?", the whole address (`http://` in attention), Cancel, System browser, Open here. Open here waits for `browser_check` (`browser.check`) and goes where the pane would refuse the page or has no engine, and when a page's own More menu, note or state asks for the system browser; "This link does not open" with the reason. Words moved from `app.link.*` to `browser.link.*`.
- **Focus** (2.0 rule 6, 9 row 7): `win.followEngine(() => browser.focusedTab !== null)`: a page with the keyboard keeps the title bar undimmed and the chat beside it seen. The core's check (`notifications::in_front`, GetForegroundWindow) was already AI-4's.
- **Keys** (2.12): a key from a page never matches a chat action in `keymap.match` (`fromPage`), whatever it is bound to; the chat's Esc acts beside a page only in the chat's column (`keys/column.ts`), so an Esc in the browser's bar no longer stops a turn. Since CH-1 the chat hears its keys on its own view and that file went (review of 2026-11-27).
- **Removed:** `BrowserSettings`, `BrowserSection`, `BrowserProfiles`, `SiteAnswers`, `hosted/BrowserHost`, the old `browser.setting.*`, `browser.sites.*`, `browser.clear/remove.*`, `link.*` words; `LinkDialog` and `BrowserProfiles` left `ui-debt.json`. Grep of spec §3's names over crates, app and scripts: empty. Old identities card: void (R10, R20).
- **Merges:** the problems store of SH-2 (in BR-3) and of AS-1 (in GP-3) were two: SH-2's stays, AS-1's About page reads `problems.about` and the settings store's reasons. Since the merge of 2026-11-27 (below) the store, the strip, About's problems and their tests are SH-3's as landed.
- **Mocks and scenes:** `link:` flag, the reference's two allowed sites; `ref:webu`, `ref:sweb`, `ref:webs` (chat column 491 px) in both themes; link dialog forms, the profiles section, a refused write; BP-1's scenes moved to the new section; live scenes `live-browser-profiles`, `live-browser-settings`.
- **Docs:** `docs/design/browser.md`, `settings.md`, ADR 0023 amended.

## Checked

| What | Result |
|---|---|
| `check.ps1 -Fast` | all PASS after the last commit (svelte-check failed once on two test typings, fixed) |
| `pnpm -C apps/desktop test` | 2255 of 2258; the 3 that failed (pane 150 ms, a strip's 5 s, scenes' flags) are timing under load and pass alone, as before this package |
| `node --test scripts/*.test.mjs` | 78 pass, 1 skipped |
| New tests | settings pages (19), link dialog (7) and prompt (3), beside the chat keys (5), window focus (3), keymap page keys; ported BP-1 tests |
| Scenes over the mocks (Vite 1510) | `ref:` and `ref-light:` `webu sweb webs` pass their sizes, looked at beside the pictures (scrim pixel-equal); profiles, link and settings scenes pass |
| Real core (dev app, fake-claude, `Monolith-dev\br-4`, CDP 9301) | `live-browser-profiles` and `live-browser-settings` pass: made, kept, renamed, moved, removed; search and SmartScreen stored and read back |

## Merge of 2026-11-27 (early review, step 1)

`task/gp-3` fe7aaf87 (which held `main` a3a44263) merged in one step, then `main` c41cdbf1 (GP-3 landed; only its report differed). Merging `main` first would have set the old GP-3 commits in this branch against `main` in 30 files; with GP-3's tip the bases match and 16 conflicted.

- **Kept from both:** the chat's Esc keeps its column rule beside a page and reads `link.kind` (AS-2's link flow) where it read `accounts.flow`; the keymap keeps `main`'s file-only keys before the page rule; "Manage profiles" keeps the identity menu's leading column of 24 and opens Browser profiles; Search's rows hold the editor's and the browser's; the dev mocks keep `link:` beside `git-prompt:` and `git-publish:`; `docs/design/browser.md` adds `main`'s Esc rule of a loading page to the keys beside a chat.
- **Taken from `main`:** the problems' store, strip, About's group and both their tests (SH-3's superset of this branch's About test); `ui-debt.json` without `LinkDialog` and `BrowserProfiles` (135); `app.*` words without `main`'s moved `warning.*`, `palette.*`, `cmd.*` and this branch's moved `link.*`.
- **Adapted:** the first steps' test no longer resets `win.engineFocused`, which follows the pane now; the profiles page's refused move says BR-3's "This profile was removed" without its full stop.
- Nothing of this package waited for GP-3: the Browser profiles section stands after Git profiles in group 1 as built. No Rust changes, so `bindings.ts` is `main`'s (`cargo test -p monolith-desktop bindings` passes without an update).

| What | Result |
|---|---|
| `check.ps1 -Fast` | all PASS (fmt, clippy, lint, svelte-check, npm-licenses, gitleaks, scan-sensitive, plugin-validate) |
| vitest: browser, settings, i18n, keys, links, shell, stores, accounts, chat, Git profiles, mocks | 857 pass (the profiles page's one failure was the full stop, fixed) |
| `node --test scripts/*.test.mjs` | 79 pass |
| Scenes over the mocks (Vite 1590) | `ref:` and `ref-light:` `webu sweb webs`, `browser-link*`, `browser-profiles-section*`, `browser-settings*`, `browser-manage*`, `browser-remove`, `browser-profiles-long` pass; `browser-link` timed out once on a cold first load and passed alone |
| Spec §3 names over crates, app and scripts | grep empty |

## Review of 2026-11-27 (step 2)

`main` 74d35b4e (FE-2) merged first, then 9202139f (CH-1), then cc2d8ad7 (GT-4, without conflicts; the gate and the tests below passed again on it). Ten findings: nine fixed, the tenth's second half rejected.

1. **Remove whose folder is held said nothing** (the row was gone before the error came): the browser store says a choice after it read the list again, under the row while the profile is listed (`Said.profile`) and in the corner once it is not. Test, mock flag `browser-held`, scene `browser-remove-held`.
2. **Try again dropped its state and focus while it asked again** (Browser profiles, Browser, Allowed to sites): the failed row stays, its button busy and focused; once read, `RowState` gives the focus to the row's control or the first one of its card. Tests in both pages.
3. **`browser.loading` unused**: deleted, with `browser.openFileHint` (unused since the review queue went); `i18n/used.test.ts` covers the browser's dictionary.
4. **No test of the chat's key rule in the chat itself**: CH-1's `ChatView` (merged) hears its keys on its own section and Esc stops no turn, so BR-4's Esc rule there gave way and `keys/column.ts` had no user left and went. `beside.dom.test.ts` mounts that chat beside a page with a running turn: Ctrl+. in the browser's bar or from the page stops nothing, in the chat it stops, Esc never; it fails with the handler on the window.
5. **A late answer of the system browser**: `LinkPrompt.confirm` counts it only for the dialog that asked; a cancelled or replaced dialog takes neither its failure nor its end, and a new dialog is not busy. Test.
6. **Focus events dropped behind 256 refusals**: `Focused`/`Blurred` are never dropped; those that wait are joined into as few as leave the focus where all of them would (exact against 2000 random sequences with closes). The user's chords and Tab out of a page are never dropped either. **Rejected:** counting the engine's focus only while the OS window is active. Tauri's own window focus on Windows is the main webview's GotFocus/LostFocus, so it is false whenever a page has the keyboard and would undo rule 6; `in_front` would be a core call per change. With nothing dropped, the engine's own LostFocus clears the flag when the window loses the focus.
7. **Search's row lost its light and control** before the status came: Search with and each Microsoft choice are one `RowState` that waits for its control in place. Test with `light()`; in Chromium "smartscreen" from Ctrl+K focuses the switch.
8. **A refused move by the keys dropped the focus**: the handle takes it again unless the user went elsewhere. Test, scene `browser-profiles-refused-move`.
9. **Lists repeated their heading while read**: three skeleton bars (`ui.loading`), as Settings' other lists; rows keep `RowState`'s spinner. Scenes `browser-settings-loading`, `browser-profiles-loading`.
10. **System browser failed in every mock scene**: the browser mocks answer `open_external_url` after 300 ms, or fail with `browser-system-fails`; scenes `browser-link-system`, `browser-link-failed`.

Merges: `ui-debt.json` keeps both sides' removals (98); `ChatView.svelte` is CH-1's.

| What | Result |
|---|---|
| `check.ps1 -Fast` | all PASS on the last commit (svelte-check had failed once: the Stop test's list row lacked `bypass`) |
| vitest: settings, browser, dev mocks, i18n, stores, links, keys, shell, chat | 709 pass after the merge of CH-1; the new tests fail without their fixes |
| `cargo test -p monolith-desktop --lib browser::` | 69 pass, 1 ignored (the new focus tests among them) |
| `node --test` ui-scenes, ui-debt, ui-rules | 26 pass |
| Scenes over the mocks (Vite 1590) | the new ones above, `ref:`/`ref-light:` `webu sweb webs`, `browser-link*`, `browser-settings*`, `browser-profiles*`, `browser-clear`, `browser-remove`, `browser-manage` pass after the merge of CH-1 (before it `browser-link` and `-vendor` timed out once on a cold first load and passed again); "smartscreen" from Ctrl+K focuses its switch |

## Integration on main 3d9f7f6b (2026-11-27)

Main moved four times while the gate ran: FE-4 (`16cb2b64`), AS-3 (`9c861235`), GP-4 (`6723427e`) and CH-4 (`3d9f7f6b`) were merged in turn; AS-3 and GP-4 merged cleanly.

Conflicts, both kept:
- FE-4: the browser mocks keep FE-4's `browser-off` beside `browser-system-fails` and `browser-held`; `ui-debt.json` keeps both sides' removals.
- CH-4: `i18n/used.test.ts` checks the browser's dictionary and CH-4's `lifecycle`, `previews` and `documents`; `ui-debt.json` drops `LinkDialog.svelte` (this package's) and the Terminal dialog and item (CH-4 deleted them), `max` 59.
- `bindings.ts` was stale on the branch (the doc of `BrowserChanged.dropped`, which the `-Fast` gate does not test): regenerated; no change after the later merges. No store migration or ADR number was taken twice.

| What | Result |
|---|---|
| `check.ps1` on `ba98b33c` | 11 passed; cargo-test failed on `cancel_stops_a_search_within_100_ms` (1.96 s on a loaded machine) |
| `check.ps1 -Only cargo-test`, twice | once `windows::live::functions::find_counts_and_moves` (a late find of the text before; `crates/monolith-browser` is main's), then PASS |
| Both tests alone, three times each | pass (cancel latency 58 ms, 1 ms, 36 ms) |
| Earlier: `check.ps1` on `5b6a3763` (FE-4 merged) and on `802e2eed` (GP-4) | 12 passed each; on `f2ea23d3` (AS-3) the `monolith-pty` test binary was gone before it ran ("never executed"), the rerun passed |

## Deviations

1. Rows that wait for the status are AS-1's `RowState` (a spinner, then "… could not be read", the reason, Try again) and lists Settings' three bars, not a plain muted "Loading".
2. The profiles section keeps the drawn "Stay signed in" label over its card; "Default" stands after the first name.
3. Every refused write of both pages is said under its row (spec: Clear data's); a removed profile's, whose row is gone, in the corner.
4. The stale line goes to the Microsoft choice changed last (`status.stale` is one flag); the first one until something was changed.
5. Since CH-1 the chat's keys are its own view's (its section hears them), beside a page or not; Esc stops no turn.
6. The link dialog's title names the host with its port; a system browser that could not start is a line in the dialog.
7. "No Git profile" and old-identity rows of 2.11: void (R27, R10, R20).

## Not verified

- With the real engine (it refuses to start under CDP, and no global input was sent on a shared machine): the title bar and a notification while a page has the keyboard, Ctrl+Enter/Backspace/Period and Esc pressed in a page. Covered by the core's `in_front` and chord-refusal tests and the UI tests above.
- The split after a restart of the real app (the layout store's test only); a screen reader.
