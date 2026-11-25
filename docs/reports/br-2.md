# BR-2: browser engine functions (report)

Date: 2026-11-25. Branch `task/br-2`; `main` at 41dbeb4 merged (BR-1, DS-2, CT-2, SH-1 and GT-1a in). Spec: [redesign/browser.md](../design/redesign/browser.md) 2.0, 2.12, 2.15, 6.3-6.6, 8. Contract: [design/browser.md](../design/browser.md); decision: ADR 0023, amended.

## Built

- **Holes:** spike row 5.14 first (passed, `cutouts` on), then `PixelHole`, `place(rect, active, holes)`, `SetWindowRgn` on the tab on screen, made anew only when it changes; no class brush.
- **Find** (`windows/find.rs`), **zoom** (`zoom.rs`, `windows/zoom.rs`: per identity and site, `zoom.json` beside the sites' answers), **context menu** (`windows/menu.rs`), **colours** (`set_color_scheme`), `TabInfo.zoom`, `ready`, `document`, `Blurred`, `Find`, permission kinds. A tab's window shows when something of its page has arrived.
- **Local servers:** `Job::pids`, `process_ids` (pipe child, console session, chat, shell), `windows/listen.rs`, `browser/servers.rs`.
- **IPC:** `browser_place` with holes; new `browser_find`, `browser_zoom`, `browser_check`, `browser_set_theme`, `browser_local_servers`. The pane's chords: Ctrl+F, F3, Shift+F3, zoom with the main and the numeric keys.
- **TS:** port, mocks (holes as a clip path, find, zoom, servers), `Page.find`, `zoom`, `ready`, `focusedTab`, `paneKey`, theme to the engine. So that every key does something: a Find strip (2.7) and "Find in page" in today's menu. `Input bare` in the design system for it.
- One comparison of folders (`monolith_store::path_key`); the desktop's copy is gone.

## Acceptance

| Line | Evidence |
|---|---|
| Live tests of 6.6 | `find_counts_and_moves`, `zoom_is_per_site_and_survives_navigation`, `holes_clip_the_pane`, `the_context_menu_is_filtered`, `the_window_shows_when_the_page_paints`, `listeners_are_found`; also `pages_have_the_apps_colours`, `a_page_says_when_it_has_the_focus` (runtime 158.0.4370.33) |
| A dev server of a terminal within 2 s, gone within 2 s | real app: listed after 151 ms, gone after 27 ms (a call takes 3 ms); one started outside, with a script in the project, listed too |
| No request before the click | both servers' logs empty; `local_servers_are_never_contacted` (source scan), `listening_child` counts connections |
| `windows` calls in allowlisted files | `monolith-browser/src/windows`, `monolith-pty/src/win.rs` |

## Checked

After the merge of `main` at 41dbeb4 (SH-1 and GT-1a landed; conflicts in `monolith-pty/src/win.rs`, where `Job::pids` stands beside GT-1a's `active` and `release`, the store's exports, the desktop's store imports, `portability.md` and `bindings.ts`, which was generated again):

- `scripts\check.ps1 -Fast`: all PASS. `cargo test`: monolith-browser 112, -pty 56, -store 44, -adapter-claude 331, -git 174, -desktop 436. `pnpm -C apps/desktop test`: 1808 + 92.
- Scenes over the dev mocks, looked at: `browser-find` (and its `-1-found`) and `browser-zoom` in Black and Fog; `browser-page`, `browser-ask`, `browser-error`, `browser-narrow` in Black.
- `the_context_menu_is_filtered` failed about once in ten runs alone: the first right click right after the page was placed asked for no menu. As `tabs_navigate_hide_and_stop` on `main`, it now clicks again until the page takes it (15 of 15 runs, then the crate's whole suite).

Before that merge:

- `scripts\check.ps1 -Fast`: all PASS. `cargo test`: monolith-browser 112, -pty 52, -store 40, -adapter-claude 309, -desktop 351. `pnpm -C apps/desktop test`: 1792 + 92.
- Real app with fake-claude (port 1600, home `Monolith-dev\br-2`, driver and one Git profile from a temporary patch, reverted): find and its wrap, three quick zoom steps in 22 ms, a new document ends the search and keeps the size, another site at 100 %, the check's codes, a hole at 150 % with the app's element in it and its rounded corners (picture of the window), Fog and Black in a profile's and a Private page, the size of a site back after a restart, and written by an exit right after a change.
- Scenes `browser-find`, `browser-zoom` and all other `browser-*` in headless Edge, Black and Fog looked at; `node --test scripts/*.test.mjs` 72.

## Found and fixed while checking

- A fast load was never seen as one (states are joined for 50 ms), so the strip stayed open: `document` tells documents apart.
- The Find strip took the focus back from the page (`find.dom.test.ts` failed before).
- A menu over a page that has not arrived froze an empty picture.
- Two runs of the live tests at once saw each other's windows; they are apart now.

## Deviations

1. An InPrivate profile ignores its own colour setting (runtime 158), so Private and local pages are told by `Emulation.setEmulatedMedia` (a constant call inside the engine). Their frames of another site and their native menus keep the system's colours.
2. A search ends at `ContentLoading` of the next document, not at `NavigationStarting`: it stays while a page is asked for and when it becomes a download.
3. The menu item is `spellcheck` (its measured name). Submenus are removed whatever their name.
4. `browser_local_servers(project?)` takes the project in view: it is first within the cap of eight. Command lines count by word, by an option's value and by `file:///` address, without `..`.
5. `TabInfo.document` and Ctrl+Shift+`=` (a shifted plus) are additions. `process_facts` and `process_started` are `Result`s (portability rule).
6. `window_hidden` (AI-4), `browser_set_chords` (SH-1) and SmartScreen at run time (BR-1) were there.
7. `EngineEvent::Find` names its `text` (spec 6.3 has `{tab, active, count}`): without it a late answer for the text before could not be told from one for the text in the strip. `Find.count` is `null` until then.
8. `listeners_are_found` (6.6) checks the table with a plain child; the job's part is `a_server_of_a_shell_is_its_projects` in the desktop, where the attribution is.

## After review

Six findings of the reviewers, all confirmed and fixed:

| Finding | Fix | Test |
|---|---|---|
| The Find strip said "No results" and turned its arrows off after every key, and showed a late count of the text before | `find` events name their text; nothing is said of a search before it has begun; the count is unknown (nothing shown, arrows on) until the engine answers for the text in the strip; at most 256 characters typed | `find_counts_and_moves` (texts named, quick typing says nothing of an earlier text), store and `find.dom` tests |
| Ctrl and the minus key did nothing on a German keyboard in the app's UI, Ctrl and the key in the place of `=` zoomed in | plus, equals and minus by the sign typed, never on a digit's or a letter's key | `keys in a page` (German minus, the keys in the place of `=` and `-`, a digit that types a sign stays the app's) |
| A NaN or infinite hole (`null` in JSON) failed the whole `browser_place` | such a measure is NaN: the hole is left out, a rectangle with one hides the pane | `a_measure_that_is_no_number_leaves_out_only_its_own` |
| Before its page arrived the pane was placed under a dialog or menu, and the engine showed the page over it when it came | hidden then too, without a picture; a picture once it arrives | `pane.dom.test.ts` (new; it fails on the old controller) |
| `own_listeners_are_listed` bound `0.0.0.0` and `[::]`: a firewall prompt on the desktop and a rule left behind | loopback only | the same test |
| No test went the whole way of a terminal's server; no test of the local page's menu | `a_server_of_a_shell_is_its_projects` (real shell, job, `of_shells`, `attribute`); the context-menu test right-clicks two links of a local page | both |

Then `main` at bfe83dc (DS-3) was merged: its `pane.dom.test.ts` (the pane under the registry's layers) and this one's are one file now, a `describe` each; the tests of the not-arrived page use the registry's `data-overlay` marks.

Checked after the fixes and the merge: `scripts\check.ps1 -Fast` all PASS; `cargo test -p monolith-browser` 115: live tests that wait for tabs and processes (`identities_are_apart_and_wiped_at_exit`, `the_browser_ends_with_a_crashed_app`, `a_kept_profile_is_signed_in_after_a_restart`, `tabs_navigate_hide_and_stop`) failed now and then under the shared machine's load, `tabs_navigate_hide_and_stop` also on the engine as it was before the review, and all passed alone; `-p monolith-desktop` 438; `pnpm -C apps/desktop test` 1988 (one viewer test timed out under load and passed alone); scenes `browser-find` and `browser-zoom` looked at.

## Not verified

- Ctrl chords and the context menu by hand, spelling suggestions in it, pinch zoom, several monitors, a runtime older than 139.
- The chats' part of the local servers end to end (`ChatSession::process_ids` with a CLI that starts a server): the fake CLI starts no server.
- The firewall rules the old listener test left on this machine (for `monolith_browser-e4ce03595eaba57f.exe` of slots s7 and s10) are still there; removing them is the user's.
- `cutouts` in the pane: `PaneController` sends no holes until BR-3 moves it to the overlay registry (DS-3, on `main` since bfe83dc). The engine, `browser_place` and the port take them.

## Integration

`main` up to 838fa2d merged (BP-1 at 664ff14, then GP-1). No migration and no ADR of this package; `0006` (GP-1) and `0007` (BP-1) stay as they are. `bindings.ts` generated again after each merge: no change beyond the merged text.

- **BP-1** (conflicts in the desktop's `browser/mod.rs` and `tests.rs`, `monolith-browser/src/lib.rs`, the port, the store and its test, `stores/index.ts`, ADR 0003 and 0023, `docs/design/browser.md`, `scripts/ui/browser.mjs`): both sides kept. The sizes of sites follow browser profiles: `PROFILE_GONE` is the profiles module's, the crate's zoom tests use `Identity::Profile`, and the desktop's zoom tests set "Stay signed in" (`set_keep`) and read one list over two runs, as the database does. The profiles' DOM test lists this package's capability flags. The store test's project in view is BP-1's (`inView`, else the layout's). The scenes take `main`'s quotes; `browser-find` and `browser-zoom` were captured again over the mocks and looked at.
- **GP-1** (merged without conflicts): `ShellHostConfig` has a `tool_env`; the servers test's shell gets none.

Full gate (`scripts\check.ps1`) on the last commit: 12 passed, 0 failed (cargo-test 762 s: monolith-browser 112, -desktop 472, -git 216, -store 51, -adapter-claude 321; `pnpm -C apps/desktop test` 2018 + 92).

Fixed on the way: `runtime-tests` `permission_cards_allow_deny_and_expire_into_a_denial` read the fake's second answer before it was written (once, under load). `chat_idle` finds the first idle the recorder ever saw, so the turn of the text queued while the first card was open still ran, and its end passed for the "Always" card's. The test now waits for that turn (5 of 5 runs, then the gate).

Load flakes of earlier full runs (CPU of the shared machine at 88 %), each passed alone three times and in the final run; no test was changed:

- `monolith-browser` live tests that stop an identity and use its folder again at once (BR-1's, the family DS-3 and BP-1 list): `choices_reach_what_is_being_opened` (`Os("0x800700AA")`, ERROR_BUSY, on the next open; in four of eight workspace runs), `stopping_an_identity_ends_what_is_being_opened` (files not free within 8 s, twice), `a_clear_has_the_folder_alone` (the same) and `a_kept_profile_is_signed_in_after_a_restart` (`FolderInUse`), once each. The crate's suite alone passed (112 in 79-90 s against 132-190 s in the failing runs). A product consequence is likely: a page opened at once after its profile's browser was stopped can fail with an unknown error under such load (`creation_error` maps no ERROR_BUSY). Left to the owner of the engine's start (BR-3 or a follow-up).
- `overlays.dom.test.ts` "closes the menu first, then the dialog, then the window" (DS-3's): 5 s timeout once; alone it passed three times, once after 5.6 s on the loaded machine.
