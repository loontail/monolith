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

## Not verified

- Ctrl chords and the context menu by hand, spelling suggestions in it, pinch zoom, several monitors, a runtime older than 139.
- `cutouts` in the pane: `PaneController` sends no holes until BR-3 moves it to the overlay registry, which DS-3 builds and which is not on `main` yet (41dbeb4). The engine, `browser_place` and the port take them.
