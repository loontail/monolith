# Status

Last updated: 2026-11-27

## Current

**Rebrand and redesign (2026-11-24, user order).** The product is now called Monolith, with the icon D3 (an isometric slab). The user approved the UI reference (`E:\workspace\monolith-brand\reference`, outside the repo) and ordered the whole redesign: every drawn function is built, functions that are in the code but not in the design go, unfinished functions (Git first) are finished. The user also lifted the app's own restrictions where they block a drawn function; the lead keeps the ones that protect accounts and credentials. Plan, rulings and progress: [design/redesign/plan.md](design/redesign/plan.md); one spec per area beside it.
- **Step 1, the rename:** done. All crates, the executable, the data folder (`%LOCALAPPDATA%\Monolith`, `Monolith-dev` in debug builds), `TERM_PROGRAM`, the `MONOLITH_*` variables, the local origins and the identifiers are renamed; the folder on disk may keep its old code name. Data of the old name is not read by the app.
- **Step 2, the redesign:** done on 2026-11-27 (main 9c321004 and the lead's doc fixes after it). Landed, each with the full gate: ai-1 (db20127), ai-4 (1d5b1e6), ds-1 (9608287), pt-1 (50c3324), br-1 (2835b5a), ds-2 (577c647), ct-2 (81b39d6), sh-1 (810a279), gt-1a (41dbeb4), ds-3 (bfe83dc), bp-1 (8160eac, browser profiles of their own, R27), gp-1 (2aaf6e1), br-2 (49cf3d2), as-1 (ec3a551), gt-1b (523bbb6), sh-2 (e51b767), as-4 (4b6e171), gp-2 (5f56bdf), ct-3 (d4ce4c7), br-3 (f259f9f), as-2 (24238a4), gt-2 (5ef6fc0), fe-1 (9af3c5e), sh-3 (67c3dfa), sh-4 (e8de94c), gt-3 (b7f4759), gp-3 (c41cdbf), fe-2 (74d35b4), ch-1 (db01809), gt-4 (cc2d8ad), fe-4 (1d18a9a), as-3 (9c86123), gp-4 (7898321), ch-4 (3d9f7f6), br-4 (c464368), ai-2 (0291fb7), ch-2 (9fc622b), fe-3 (d7d296c), ai-3 (4aa2d4a), ch-3 (f96311e), ct-4 (57b978c), ct-1 (3cd361d), ds-4 (3785383): all 43 packages landed. Quality round running since 2026-11-27 15:20: the QA packages of docs/design/redesign/quality.md (twelve areas in parallel, then qa-docs), each audited and fixed, reviewed, gated and landed by the program. QA landed: qa-changes (32c3bb3), qa-perf (6b69fcf). Since 20:30, on the user's word ("ускорь максимально"), the other ten QA branches (fixed and reviewed) land as one merge train: merged together, one full gate and the ref scenes on the combined tree, then main fast-forwards; qa-docs is written beside it and lands last. The train landed at 21:00 (main 1ed2c63c; full gate and the ref scenes with --a11y green on the combined tree): qa-ds, qa-shell, qa-settings, qa-chat, qa-context, qa-files, qa-git, qa-browser, qa-core-a, qa-core-b. Left: qa-docs (in review). Running again since 2026-11-27 01:07 on the user's word ("продолжай"; paused 00:59-01:07): the program works on the user's standing order of 2026-11-24, and syncing, reviewing, gating and landing packages on main is part of it. A status question of the user, or a request to look at the app, never pauses it; only the lead does. Progress: `git log main --grep "Merge task/"`; each package's report is `docs/reports/<id>.md`; a "wip" commit on a branch is unfinished work that its next agent finishes.
- **Open after the redesign (2026-11-27):** (1) the chat's scrolling is over its budget (chat.md 2.22, brief 11: single frames of 18-24 ms at a notch; qa-perf kept it, docs/perf/qa-perf-2026-11-27.md); (2) checks only the user can make: Continue in another account with real accounts (S4), GitHub and GitLab sign-ins, a real screen reader; (3) ADR 0003 (threat model) is still proposed and written for the PTY era; (4) design notes of the QA reports: the empty composer's Send (reference primary, app disabled, C9) and the menu row's mark sizes (design-system.md 2.9); (5) keep/pc-1-codex stays unmerged (Codex postponed, R12). On the user's word the branch `stable` was moved to main 6ae84bb2 and a release build of it (`pnpm build`, NSIS, 0.1.0) was installed per user to `%LOCALAPPDATA%\Programs\Monolith` with Start menu and desktop shortcuts; it starts clean on its own data root `%LOCALAPPDATA%\Monolith` (nothing read from the old app's data). The user works in it from now on. The lead's notes of the program: `E:\workspace\monolith-wt\program` (followups.md, leftovers.json), outside the repo.
- **User decisions, 2026-11-25:** no "Open in terminal" and no automatic archive of chats, chats are archived only by the user (plan R29, package ch-4 deletes what exists); browser profiles are a third kind of profile, independent of AI accounts and Git profiles (plan R27, package bp-1); no migrations and no reading of old data, the app is in development (plan R20); Codex is postponed (plan R12; the unfinished provider kit is kept on `keep/pc-1-codex`, not merged).

**Post-discovery program, wave 2 merged** (2026-11-24). Plan: [roadmap.md](research/discovery-2026-11-22/roadmap.md) (waves 2-6, work packages W2-00 … W6-05). Gate green (12/12) at 831afb9 (W4-08b merge).

**Dispatch is paused (user decision, 2026-11-24, relayed by the lead).** After the browser work is finished, no new package starts: the user is implementing a new design in another chat, and a redesign of the UI follows. All packages that were in flight have merged (W5-04, W4-07, W5-05 and W4-08b). After W4-08b merges, nothing new is dispatched until the user says so. The rest of the queue is under "Paused" below. Another session may work in this checkout.

**Handoff for the redesign (2026-11-24).** The design chat starts here.
- **Last gated commit:** 831afb9 (full gate, 12/12). Everything after it on `main` is documentation only.
- **UI changed since `stable` (14375e9):** 291 files under `apps/desktop/src` (from git; `components/` = `apps/desktop/src/lib/components/`). By area:
  - *Title bar tabs:* `layout/TabStrip.svelte` and `tab-kinds.ts` (kinds `chat`, `file`, `preview`, `diff`, `review`, `gitRepo`, `browser`), `layout/CenterArea.svelte`, `lib/layout/tabs.ts`, `stores/layout.svelte.ts`. `TitleBar.svelte`, `ChatTab.svelte` and `Sidebar.svelte` did not change.
  - *Right panel:* `layout/project-views.ts` and `bottom-panels.ts`; chat section: `chat/panel/ChangesTab.svelte`, `UsageTab.svelte`, the Extensions and Permissions views. `ContextPanel.svelte` and `PanelTabs.svelte` did not change.
  - *Files, Git, Search:* `workspace/FileTree.svelte`, `SearchPanel.svelte`, `QuickOpen.svelte`, `git/GitPanel.svelte`, `git/RepoTab.svelte`, `RefusedFolder.svelte` (new).
  - *Editor:* `workspace/EditorPane.svelte`, `ReviewTab.svelte`, `ReviewHunk.svelte`, `ProblemsPanel.svelte`, `workspace/lsp/`, `lib/workspace/{editor,lsp}/`. `EditorTab.svelte` and `CodeEditor.svelte` did not change.
  - *Previews and viewer frames:* `workspace/viewers/`, `ViewerFrame.svelte`, `ViewerFrames.svelte`, `PreviewTabView.svelte`; pages in `apps/desktop/src-viewers/` (PDF, HTML, 3D).
  - *Browser tab (W4-08b):* `components/browser/` and `lib/browser/`, all new. Only `BrowserTabView` and `lib/browser/pane.svelte.ts` know where the engine's window goes: a redesign keeps the `[data-browser-slot]` element, and the engine covers whatever is drawn there. W4-08b also changed `LinkDialog.svelte`, `CommandPalette.svelte`, `Notices.svelte`, `settings/sections.ts`, `keys.ts` and `terminal/keys.ts`.
  - *Cards and chat:* `cards/{InteractionCard,PermissionBody,SchemaForm,WorkflowBody}.svelte`, `chat/ChatComposer.svelte`, `PathMenu.svelte`, `SessionDetails.svelte`, `chat/rows/`, `composer/AtPicker.svelte` and `OptionChips.svelte`. `ChatView.svelte` did not change.
  - *Extensions and MCP library:* `extensions/` (library, MCP servers, sign-in dialogs); the confirm buttons wait 700 ms (`lib/gate.svelte.ts`).
  - *Settings:* `settings/sections.ts`, `stores/ui.svelte.ts`; new section `browser`. *Status bar:* `statusbar/slots.ts`, `LspItem.svelte`; `StatusBar.svelte` did not change.
  - *Registries later work fills:* `CENTER_TAB_VIEWS`, `PROJECT_VIEW_VIEWS`, `SETTINGS_SECTIONS`, `STATUSBAR_*`, `PANEL_TABS`, `EDITOR_EXTENSIONS`.
- **Restart edge case (W4-07):** WebView2 refuses different options on a data folder that an old browser process still holds, so the first start after this update can fail once. Start the app again.
- **Open user questions:** see "Waiting for the user" (clear the older `Web Data`? component downloads? `run.ps1`?) and the paused packages below.

Wave 2 is merged; W2-02 (V1) was the last item (d1cfdd2). `stable` at 14375e9. The installed CLI is now 2.1.331.

**Wave 3 is merged except W3-09 (V2 real-CLI spike), the next real-CLI run** (as of dbda4d1).

Merged: W4-08b (831afb9), the browser pane's tabs, identities and UI (report: [reports/w4-08b.md](reports/w4-08b.md); design: [design/browser.md](design/browser.md); ADR 0023 and ADR 0003 T37, T39, T41, T42 and T44 updated). Gate green (12/12). The last package before the pause.
- **The `browser` tab kind** with an address bar, identity chip, blocked list, "Offline" and "Web: n" states, strips for questions and downloads, Settings › Browser, "Open in browser" for HTML files, and Ctrl+Shift+B.
- **Identities** keep separate cookies, can be suspended, and are deleted with their folder. Local HTML pages run offline; "Load from the web" opens them again with named hosts only.
- **Nothing is answered without the user's click:** seven commands make a `BrowserClick`, and a strip takes no "yes" in its first 500 ms.
- **The isolation failure of W5-04's gate run (second engine on a used folder):** explained and fixed. Inside one process the folder lock does not keep a second environment out; the app now claims the folder itself (`windows/claims.rs`), and the test asserts that the first browser is alive. The app has one engine, so a user could not have met it.
- **W4-07's environment test is kept and extended:** exactly one environment in the app, the main window's, and the crash switch on it and on every identity.

Merged: W4-07 (1ad4db3), the MCP server library (report: [reports/w4-07.md](reports/w4-07.md); contract: extensions.md "MCP servers and registries"; policy.md "MCP servers, one at a time"; ADR 0024, accepted). Gate green (12/12).
- **Library:** add, sign in to and remove MCP servers by hand or from registries. A registry is asked only after opt-in and a click; packages are mapped to pinned commands; secrets go on stdin only. The managed policy is judged per server.
- **D5's question:** it cannot be answered by a double-click or by the same click that opened it, and the buttons wait 700 ms. It now covers the chat's MCP sign-in and the W3-02b server switch (`ownSetupConfirm`), so the W3-02b D5 gap is closed.
- **Typed text (dbdcd57):** WebView2's autofill kept typed text in its `Web Data` file. The main window turns it off from now on; text typed earlier stays in existing data roots, and nothing was deleted.
- **Crash reports (C12):** the main window's environment, built in `window.rs` with wry's defaults repeated, sets `IsCustomCrashReportingEnabled=TRUE`, so crash data is not sent to Microsoft. A test pins wry 0.57.3: every wry or Tauri upgrade must recheck it.
- **Incident, in the report's words:** the crash check made WebView2 try to upload one crash report to Microsoft; whether it arrived is not known.

Merged: W5-05 (23f21e7), office documents, notebooks, archives, fonts, images and data files (report: [reports/w5-05.md](reports/w5-05.md); ADR 0012 and ADR 0022 updated, no new ADR). Gate green (12/12). Bindings regenerated, unchanged.
- **Readers:** a portable `monolith-preview` crate with no IO and capped sizes, opened through the ADR 0012 guard. Spreadsheets, SQLite, Parquet, Word/PowerPoint/OpenDocument outlines, EPUB, notebooks, archives, fonts and more pictures; nothing is extracted to disk, and credential files in archives are neither listed nor unpacked.
- **Old office and page views:** the user's LibreOffice on a click, when installed. It was not installed here, so the real converter is untested.
- **Own readers replaced most candidates:** `ttf-parser` was refused by `cargo deny` (RUSTSEC-2026-0192), and `docx-preview`, `zip` and `tar` were not used for previews. `image` gained tiff, tga, dds, qoi, pnm, hdr and exr; `calamine`, `ruzstd`, `snap` and `lzma-rust2` are new. No npm package.
- **Not verified, per the report:** files made by real Office or Photoshop, JPEG XL (one sample did not show), other Parquet writers, a release build and the light theme.

Merged: W5-04 (632d477), the 3D and CAD viewer (report: [reports/w5-04.md](reports/w5-04.md); ADR 0022 "3D models"). Gate green (12/12) at 1f19cf2, on the third run.
- **Formats:** glTF, GLB and VRM, OBJ, STL, PLY, FBX and 3MF, drawn in one worker per file (three 0.187.0, fflate 0.8.3). STEP, IGES and BREP say they need a CAD program; "Open in FreeCAD" opens the file.
- **Guards:** caps on file size, triangles, textures and inflation; remote and unused files are listed, not loaded; no network request from the frame.
- **Gate runs:** the first failed because `cargo-test` read a `dist/` built before the new page existed. Fixed in ebf4d30: `cargo-test` builds the viewer pages first, proven by a full gate from a deleted `dist/`. The second failed once in W4-08a's `windows::live::identities_are_apart_and_wiped_at_exit`: a second engine on a folder in use opened instead of being refused. That test passed 33 of 33 runs afterwards, alone, under load and with its whole suite, so the cause is unknown and nothing was relaxed. The third run passed.
- **Not verified, per the report:** FreeCAD was never started (not installed here); other graphics cards and memory were not measured; the page was not opened under `tauri dev` since SEC-01.

Merged: W2-02F (dbda4d1), the V1 fix-forward (report: [reports/w2-02f.md](reports/w2-02f.md); ADR 0009 and ADR 0015 updated; a note in ADR 0008). Gate green (12/12). All 19 rows F1-F19 are done; no real `claude` was run.
- **Flips (F1):** `THINKING_DISPLAY_FLAG_VERIFIED` and `QUESTION_FREE_TEXT_VERIFIED` are true, `VERIFIED_CLI_VERSION` is 2.1.331.
- **`@` picker (F7):** it asks W4-05's index; `file_suggestions` is gone from the code.
- **Ends (F19):** what outlives its closed input ends through the job after the grace, with idle close, Stop and quit included.
- **Conformance:** values are compared too; the fields only the real CLI sends went from 60 to 1.
- **Also (F18):** a CLI worktree inside a Monolith worktree now blocks its removal.
- **Limits:** only F19's fixes were mutation-tested at the end; the Haiku plan note has seen Haiku 5.5 only.

Merged: SEC-01 (e131a35), the dev page CSP and the refused-folder messages (report: [reports/sec-01.md](reports/sec-01.md); notes in ADR 0003 T17, T22 and T23, ADR 0012 and ADR 0022). Gate green (12/12).
- **Dev CSP:** Vite sends the shipped `csp` on every response, plus the HMR websocket and a hash per inline script, so dev and production cannot drift. `devCsp` is gone from `tauri.conf.json`. A test fails without the header.
- **Refused folders:** Files, Git and Search say why a project's folder shows nothing (`ws_refused_roots`: `dataRoot`, `denied` or `unavailable`, no path).
- **Git refuses what the guard refuses:** a repository gets an id only if its folder, its work tree and both git folders pass the guard, and every git command checks again.
- **Fonts:** KaTeX fonts are files in the build, so the production CSP allows them all; the packaged build had lost one.
- **Not verified, per the report:** the default port 1420, `denied` and `unavailable` on screen, the KaTeX font in a packaged build on screen, and objects borrowed through `objects/info/alternates`.

Merged: W4-08a (6dd1e22), the browser pane's engine (report: [reports/w4-08a.md](reports/w4-08a.md); design: [design/browser.md](design/browser.md); ADR 0023, accepted; ADR 0003 T33-T45, proposed). Gate green (12/12) at 6dd1e22; two later commits change comments, one assertion message and ADRs (fast gate 8/8 at 612ab46).
- **Crate `monolith-browser`:** a `BrowserEngine` trait with capability flags, the URL policy, the request guard, identities and data folders; the Windows engine, and a refusing engine elsewhere. 8 commands in the app ACL. The only UI is a development pane, kept out of production builds.
- **Isolation:** a hostile page reached no Tauri object, app host, file origin or dev server. The resolver rules are needed beside the request filter: without them a WebSocket reached `tauri.localhost`.
- **Lifetime:** a kill-on-close job ends the browser with the app; identity data is wiped at exit and after a crash unless the user keeps it. It refuses to start under `MONOLITH_DEV_CDP`, the WebView2 overrides or a registry override.
- **Not tried, per the report:** other monitors, DPI changes, IME, screen readers, keys pressed by hand, a proxy, and CI without a desktop session.

Merged: W4-01 (6016a68), PDF and static HTML viewer frames (report: [reports/w4-01.md](reports/w4-01.md); ADR 0022, accepted, renumbered from 0021 at the merge; ADR 0003 T17 and T24). Gate green (12/12) at 0a562b0.
- **PDF** (pdf.js 6.5.438): pages, thumbnails, zoom, find, text selection and passwords. **HTML** opens as a static page: own pictures and styles only; scripts, remote addresses and forms do not work.
- **Isolation:** the pages run in frames on Monolith's own origin, `http://monolith-view.localhost`, served by its own WebView2 handler, with a CSP on every answer, no IPC in any directive and frame navigation limited to that origin.
- **Probe:** `scripts/frame-probe.mjs` (19 of 19 on WebView2 158, Tauri 2.12.7); a gate test compares its record with Cargo.lock, so it reruns on every Tauri upgrade.
- **Merge:** two additive list conflicts (i18n areas, workspace API); bindings regenerated, unchanged. New pnpm package `apps/desktop/src-viewers`: run `pnpm install`.
- **Not verified, per the report:** no vulnerable pdf.js was run as a positive control for the FontMatrix payload; password PDFs, large PDFs and the light theme were not seen live; memory was not measured.

Merged: W4-06 (ab1742d), the extension library for plugins and marketplaces (report: [reports/w4-06.md](reports/w4-06.md); contract: extensions.md "Library (W4-06)"; ADR 0021, accepted). Gate green (12/12). `bindings.ts` was regenerated at the merge.
- **Settings › Accounts › Extensions:** Library, Plugins, Marketplaces, MCP servers, Skills, Agents, Commands, Styles and Hooks, for the account alone or with a project.
- **The CLI's own commands, one per click** (ten `library_*` commands, in the ACL list): never `-y`; secrets on stdin only; one command per account at a time; a command a marketplace declares runs only after a second click with its hash.
- **No network before opt-in (D5):** opening any tab starts no process. The MCP probe runs on a click, behind the folder's trust. The account's own default login asks once more.
- **Managed policy:** the lock is all or nothing for now, because a `PolicyView` has no plugin ids (accepted by the lead).

Merged: W4-05 (3b92d45), quick open, project search and replace (report: [reports/w4-05.md](reports/w4-05.md); ADR 0012 "Quick open and find in files"). Gate green (12/12).
- **Quick open (Ctrl+P):** fuzzy files, `name:line`, `:line`, and `@name` for a definition or heading of the file on screen.
- **Search (Ctrl+Shift+F):** literal or regex, globs, streamed results. Replace is previewed and runs only on a click, through W3-14's version-checked write path; files with unsaved edits and view-only files are left out.
- **Guard:** one walk that follows no links feeds the index and the search; contents are read only through the ADR 0012 guard, so protected files are never indexed or searched.
- **IPC:** `ws_quick_open`, `ws_search`, `ws_search_cancel`, `ws_replace` (in the ACL list). New crates: `frizbee`, `grep-searcher`, `grep-regex`, `grep-matcher`, `globset`; the licence step passes.
- **Performance, as the report measured it (200k files, release):** quick open 24 ms, first search results 29 ms.
- **Limits:** network drives and cloud placeholders are untested; the composer's `@` still asks the chat's CLI first.

Merged: W2-02 (d1cfdd2), V1: the real-CLI verification on 2.1.331 ([spike-v1.md](research/discovery-2026-11-22/spike-v1.md); fixtures in `fixtures/claude/2.1.331/stream/`; harness in `spikes/stream-probe`). Gate green (12/12) at d1cfdd2. No product code changed; fake-claude's defaults follow the recorded shapes.
- **Turns:** 18 Haiku and 2 Opus 5.5, no Fable. One Haiku turn mostly ran on Sonnet 5.5, because the CLI plans on Sonnet when Haiku is selected.
- **Conformance test:** `crates/fake-claude/tests/conformance.rs`. The mapper knows every real frame; all kinds match except `system/commands_changed`, which the fake never sends.
- **Fix-forward list F1-F19** in the report; done in W2-02F (dbda4d1).
- **Went wrong, in the report's words:** a script answered every card with a catch-all allow, so a `Glob` over `%LOCALAPPDATA%\Monolith-dev` was allowed by accident (one file name returned); the harness now denies any call a script did not name. A run wrote `Bash(mkdir userdir *)` to the spike profile's user settings; it was removed.

Merged: W4-10 (3b9d1ab), language servers in the editor (contract: [design/lsp.md](design/lsp.md); ADR 0020, accepted). Gate green (12/12) at 528ffaa. There is no report file: the harness blocked the agent from writing one.
- **Client** over W4-12's host channel, with no new IPC command: diagnostics and a Problems panel, hover, completion, signature help, definition, rename, formatting and code actions, with per-language settings (`editor.languages`; format on save off by default).
- **Start (L16):** only in a folder with Monolith trust and after the Start click for that exact launch. Two starts at once make one server (cca464f).
- **Edits:** a server never writes. Its edits become a preview, and only Apply writes, version-checked; one URI outside the roots refuses the whole edit.
- **Server text is data:** lsp-client writes documentation through `innerHTML`, so only escaped text reaches it (`lsp/plain.ts`, with a test).
- **Dependencies:** `@codemirror/lsp-client` 6.3.1 and `@codemirror/lint` 6.9.8; `happy-dom` 20.14.6 for tests only; the crate `fake-lsp`. The licence steps pass.
- **Test fix (528ffaa):** the gate at 3b9d1ab failed once in W3-05's `an_open_usage_view_reads_on_open_and_at_most_once_per_turn`, which passed 3 of 3 runs alone. The two reads go out concurrently, so the test now accepts either order of exactly one of each.

Merged: W3-10 (b86cd08), spike S8: the browser pane and the in-band MCP route ([spike-s8.md](research/discovery-2026-11-22/spike-s8.md); code in `spikes/browser-pane`, standalone). Fast gate green (8/8) at b86cd08.
- **Option C works:** own WebView2 controllers in a child HWND gave a page no Tauri bridge, no app IPC and no message to the host.
- **Raw CDP is too strong to expose:** a page it opened outlived the app. W4-08a needs a kill-on-close job, W5-01 a method allowlist.
- **Local HTML needs our own handler:** WebView2's folder mapping served a hard-linked outside file and let the page reach loopback services.
- **Open:** whether the CLI accepts a `type:"sdk"` MCP server from a raw client (R1). Its proposed threat rows became ADR 0003 T33-T45 at the W4-08a merge.

Merged: W4-03 (e7201a3), the review queue and agent-aware editing (report: [reports/w4-03.md](reports/w4-03.md); ADR 0018 "Reverting an agent's change"). Gate green (12/12).
- **Queue:** changes by turn and file from the CLI's patches, with Keep and Revert per hunk or file. Review tab (kinds `review`, and `diff` for one file), and "Review N" in the turn footer, the editor toolbar and Changes.
- **Reverts are user writes** (`review_write`, `review_trash`): version-checked, refused on a dirty file, and refused in Rust for a file the chat did not edit (`notEdited`, `outside`, `notCreated`).
- **Editor:** added and removed lines marked, a gutter bar "Edited by <chat>", Keep and Revert in place. No marks above 5 MB.
- **Comments and range chips** (`@path#a-b`) are composer drafts; nothing is sent until Send (C4).
- **Limits:** the queue reads the edit tools' patches only, so shell-made changes are not in it; only live chats count; an edit without a patch can only be marked reviewed; a reverted change cannot be put back from the queue.

Merged: portability (41c992c), docs only: the audit and plan for macOS and Linux ([design/portability.md](design/portability.md), packages P-01 to P-17) and ADR 0019 (platform boundary, proposed). Fast gate green (8/8) at 41c992c.

Merged: W4-04 (e101c54), the Git panel and per-repo Git tabs with the commit graph (report: [reports/w4-04.md](reports/w4-04.md)). Gate green (12/12).
- **Project › Git panel** (Ctrl+Shift+G): the root, nested repositories (4 levels, at most 32), submodules and worktrees. Each row shows the branch, ahead/behind from local refs and the change count, with the chat's repository first. Staging and unstaging a file or a group, and a one-line commit box. A click on a change opens the repository's tab at its diff.
- **Repository tab:** a branch switcher, a commit box, branches, remote branches, tags, worktrees, and the commit graph: branch lanes, ref pills, virtualised rows, a filter, and keyboard navigation. Commit details come with per-file diffs. The first 20,000 commits load, then "Show 20000 more".
- **Writes:** commit, amend, stage, unstage, switch and branch create, each on a click. A write whose hooks are present needs the folder's Monolith trust and the exact hook names confirmed in a dialog. Hooks are never skipped or redirected. Reads never run configured programs, and there is no fetch, pull or push (C12).
- **Isolation:** git commands take repository ids that `git_repos` registered, never paths.
- **Performance (real app, 10k commits):** rows after 839-863 ms, normal scroll frame p95 6.2 ms.

Merged: W3-02b (119f20a), per-chat extension choices, plus the three follow-ups (report: [reports/w3-02b.md](reports/w3-02b.md); extensions.md; ADR 0009 updated). Gate green (12/12).
- **Choices:** a chat turns plugins, skills, MCP servers, account connectors and agents off or on for itself, and picks the output style, without touching the user's or the project's files. They are stored as `ChatOptions.extensions` (`ExtensionChoices`). They are restrictions and selections only: never allow rules, never `--mcp-config`, `--plugin-dir` or `--strict-mcp-config`.
- **At every launch:** the generated `--settings` carries `enabledPlugins` (`true` only for plugins `claude plugin list --json` lists as installed), `skillOverrides`, `deniedMcpServers`, `disabledMcpjsonServers`, `disableClaudeAiConnectors`, `Agent(<name>)` deny rules and `outputStyle`. `ALLOWED_SETTINGS_KEYS` grew with per-value checks, and a test ties it to the psm1's `ForbiddenSettingsKeys`.
- **Live, on the click:** plugins go through `apply_flag_settings`, then `reload_plugins` with a hold on cache impact, so a held reload needs a second click. Skills apply live; MCP servers use the live `mcp_toggle`. Agents, the output style and connectors take effect at the next start, or with "Apply now", which restarts the chat (with the approvals sentence). Managed values are read-only (C8, `policyLocked`).
- **IPC and UI:** `session_extensions_choose`, `session_extensions_plugins`, `session_extensions_reload` and `session_extensions_restart` (in the ACL list), plus switches, a held-reload dialog, a pending bar and a restart dialog in the Extensions tab.
- **Follow-ups closed:**
  - the account sign-in now refuses `mcpSignInRunning` while an MCP sign-in of the same account runs, even after its chat stopped;
  - the `mcp_toggle` route sits behind `MCP_TOGGLE_LIVE`, mirrored in the UI and pinned by a test;
  - `clean-env.ps1` passes `FAKE_CLAUDE_*` only next to the workspace-built fake-claude (`scripts/clean-env-fake.test.mjs`). CLAUDE.md says so (f3e184c).

Merged: W3-11 (ef422fa), attention: notifications, the status bar, login expiry, and attaching running chats at load (report: [reports/w3-11.md](reports/w3-11.md)). Gate green (12/12).
- **Windows notifications** (`notifications.rs`, WinRT; three new `windows` features): "needs you" once per card, and "finished" once the chat is idle with no card, background task or running CLI state. Both are sent only while the window is unfocused or minimized. The text comes from the store, never from the UI: the chat's name after a rename, else "Chat in <project>", plus the card's kind and tool name. A click only brings the window forward and opens the chat and card. Monolith's notifications are cleared at exit.
- **Taskbar count:** an amber overlay with the Inbox's own number.
- **Settings › Notifications:** three switches, all on by default.
- **Status bar** (22 px, with slots):
  - left: each signed-in account with its fullest plan window and its sign-in warning (from `auth status` and the new `result.credential_expires_at`, B2 CLN-13);
  - right: the active tab's items, W2-12's policy badge (moved from the title bar) and the CLI item ("CLI 2.1.330" or "CLI updated · re-verify").
- **Limits source:** W3-05's `profile.limits.<id>` and the chats' live reports, as W3-05 asked (the `rate_limits` table is not read).
- **Follow-ups closed:**
  - at app load `sessions.attachRunning` attaches live chats with reads only, which closes W3-01b's W3-11 item;
  - the editor's footer items now sit in the status bar (`STATUSBAR_CONTEXT`), so the file tab has no footer of its own, which closes W3-14's item.

Merged: W3-14 (515ae50), the editor MVP (report: [reports/w3-14.md](reports/w3-14.md); ADR 0017 editor engine and ADR 0018 autosave and agent edits, both accepted; ADR 0012 updated; perf: `docs/perf/editor-w3-14-2026-11-24.md`). Gate green (12/12).
- **Editor:** file tabs edit in CodeMirror 6 (11 pinned `@codemirror/*` and related packages, in a lazy chunk; the startup bundle shrank by 66.8 KB). It has highlighting, multi-cursor, find and replace, folding and comments. A 24 px footer inside the file tab shows position, indentation, encoding, mixed line breaks and language.
- **Saving:** Ctrl+S, Save All, and autosave after 1 s idle and on focus changes. Autosave waits while Claude has an Edit in flight on the file or a card for it. A clean tab reloads on disk change with the cursor kept; a dirty one gets a conflict choice. Mixed CRLF, LF and CR save byte-identical.
- **Read-only cases:** Claude's config files, files reached through a link, files that did not decode cleanly (with Reopen with encoding…) and read-only roots.
- **Size bands:** up to 5 MB everything; then the plain editor up to 20 MiB; above that a placeholder that hands off to W3-06b's large-text viewer (`LARGE_TEXT` raised to 20 MiB at the merge).
- **Write path (`monolith-workspace`) and the Files tree:** the workspace write commands and `fs_open_text`, and Files with New, Rename, Duplicate, Delete (to the Recycle Bin), move and Copy path. Writes refuse a project folder that was later replaced by a link to a share (ADR 0012); reads still follow it (follow-up below).
- **Merge:** clean. The branch had already resolved W3-06b's `FilesView.svelte` change at 4aa68ba and renumbered its ADRs to 0017 and 0018 (5b2a2b7). `pnpm install --frozen-lockfile` ran in main for the new packages.

Merged: W3-06b (67435d4), chat previews, the `preview` tab kind, links and rich tool cards (report: [reports/w3-06b.md](reports/w3-06b.md)). Gate green (12/12).
- **Preview tabs** (`CENTER_TAB_VIEWS.preview`, one lazy chunk per viewer):
  - images and SVG, with zoom and pan;
  - video and audio over `monolith-fs` Range;
  - Markdown through the chat's safe renderer, loading local images only;
  - a JSON tree parsed in a worker (up to 50 MB);
  - a CSV grid over `fs_table_page`;
  - a log and large-text viewer with ANSI colours and Follow;
  - hex with a data inspector;
  - a facts card with "Open with" for everything else. PDF and HTML viewers stay with W4-01.
- **Links:** paths in code spans, tool rows, tool output, patch headers and MCP resource links become links only once the core resolved them in the chat's roots, batched as one `fs_resolve` per tick. Shares, device paths and missing files stay text. The path menu (right click) offers Open, Attach as context (`@path`, sends nothing), the editors, Explorer and Copy.
- **Rich cards** from W2-09's structured results: a Read excerpt with line numbers, Edit and Write patches with Review and Open, shell chips (commit, push, branch, PR), MCP resource links, a PDF page strip, finished-agent facts, and result images with a lightbox.
- **KaTeX 0.19.1 (MIT):** a lazy chunk, with formulas in the chat and in Markdown files. A formula that asks for trust (`\href`, `\url`, `\includegraphics`, `\html*`) stays its source. The main chunk grows by 44,382 B.
- **Composer:** an `@` file picker over the new `ReadRequest::FileSuggestions` (`session_file_suggestions`, a D1 view read, in the ACL list), with the folder listing as the fallback. PDFs and UTF-8 text files attach as document blocks.
- **Merge:** clean. It adds the npm dependency `katex`; `pnpm install --frozen-lockfile` ran in main before the gate.

Merged: W3-01b (916c34c), background counts on rows, tabs and the title bar (report: [reports/w3-01b.md](reports/w3-01b.md); activity.md). Gate green (12/12). Frontend only: no new event, command or Rust change.
- **One number per chat:** `lib/activity/aggregates.ts` counts the CLI's live set plus pending wakeups and crons, which matches the Activity tab's header. Nothing is counted from start and end pairs (brief §8.5). The selectors are `sessions.activity.backgroundOf(id)` and `appWide`; W3-11's status bar reads `appWide.total`.
- **Where it shows, all through slots:**
  - a `RunningChip` on chat rows and on the chat tab (the old "N running" chip);
  - a project sum while collapsed;
  - a "Background" state, a breathing ring on an idle chat whose work runs on, on both the row and the tab;
  - a title-bar `RunningPopover`, shown only while the count is above 0.
- **Popover:** grouped by chat. It has W3-01a's Show in chat and Stop (an agent asks first on its row) and display-only jobs. It closes when the last work ends.
- **Limits:** a chat this run did not attach counts nothing (for example after a webview reload). The sidebar's "Background" item and the palette's `is:background` still read a stored status that structured chats never set. Both are follow-ups below.

Merged: W3-07 (1083f63), the Permissions view and the elicitation route (report: [reports/w3-07.md](reports/w3-07.md); contract: [design/permissions.md](design/permissions.md); ADR 0016, proposed until V2 Q17; ADR 0009 updated). Gate green (12/12) at 332cf39.
- **Permissions view (L2, read-only):** a shared view in the panel's Permissions tab and Settings › Permissions, which lists this window's running chats. It shows Allow / Ask / Deny by scope, with marks for managed, session-only, Monolith's own deny rules and the source file, plus skipped files and Folders. It reads `list_permission_rules` once per open and on Refresh (D1, `session_permission_rules`, in the ACL list); a test pins that no command writes a rule. Permission cards link to it with "View rules…".
- **Elicitation route:** MCP `elicitation` control requests on the chat's own stdin and stdout become the existing elicitation cards, carrying the server's display copy, `propertyOrder` and `urlRefused`. Answers go out only from a click (`{action, content?}`). Expiry, a changed runtime folder and internal errors decline. `elicitation_complete` closes an open URL card without writing an answer.
- **Hook switch:** `STRUCTURED_ELICITATION_HOOK = true` until V2 Q17. With it off, or under the managed `noHookRoute`, a chat loads no plugin, no `--plugin-dir` and no bridge address or token. `MONOLITH_DEV_ELICITATION_HOOK=0` (debug, allowlisted in `MonolithDev.psm1`) tries the stdio-only route.
- **ADR renumber (35c6406):** W3-07 added its ADR as 0015, which W3-01c holds. It is now `0016-elicitation-route.md`, and its references in code comments, the docs and the report follow.
- **Test fix (332cf39):** the gate at 1083f63 failed once in `hub::tests::routes_by_token_and_drops_after_unsubscribe` (status 0 instead of 404); it passed 3 of 3 runs alone. The test client sent its request in pieces, so under load the body could reach an already-closed socket, which reset the connection and lost the 404. It now sends the request in one write, with the assertions unchanged; the hub tests then passed 10 of 10.

Merged: W3-02c (69ef37c), the `/` menu by source and timeline chips (report: [reports/w3-02c.md](reports/w3-02c.md); extensions.md). Gate green (12/12).
- **`/` menu:** grouped by source (Recent; Yours and this project's; Plugins; From your account; MCP prompts; Built-in; Other), from W3-02a's `commandsChanged.origin`. It is an ARIA 1.2 listbox with labelled groups. Rows show the namespace, argument hint, up to three aliases and the description.
- **Search and recents:** fuzzy matching on name, alias and description, with the best group first so Enter picks the best match. Recents come first: only commands the user sent with Enter or Send, at most 20 stored per window and 5 shown. Terminal-only commands are hidden. A pick only fills the draft (C4).
- **Timeline chips:** MCP rows show the server and its source ("tracker · Plugin issue-kit"), skill rows their source, and subagent blocks a source chip. Agent chips need a context breakdown from a Usage view (D1). A source nothing reported is left out.
- **fake-claude:** with `FAKE_CLAUDE_EXTENSIONS=rich`, a plugin skill and a plugin agent.

Merged: W3-01c (760f826), workflows, schedules and Claude's checklist (report: [reports/w3-01c.md](reports/w3-01c.md); ADR 0015, accepted: where each D7 item lives; activity.md, chat-structured.md §21). Gate green (12/12).
- **D7 (3):** a per-profile switch, "Show Claude's checklist" (Settings › Accounts), off by default. It is stored as `profile.features.<id>` and set by the click-only `profile_set_feature`. When on, it puts `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` into the generated `--settings` env of structured chats only, applying at each chat's next start. The process env never carries it; the Appendix B poisoned-environment test and the settings allowlist tests are updated.
- **Workflow card:** a card variant keyed by the tool. It shows the name, description and planned phases from the input's literal `meta`, plus the relaunch, usage and Ultracode notes. It keeps Once / Always / Deny and the rule scope picker. Workflow tool rows and Activity rows follow the run.
- **Scheduled section:** cron and wakeup rows with their next fire, end date and prompt. "Ask to cancel" only puts a request into the composer, because no control request cancels a job. Nothing is sent or written.
- **Checklist:** an Activity tab section with ids and progress, and a "Checklist n/m" chip on the activity line that replaces the sticky todo card. The Todos tab shows only while there is a list.
- **fake-claude:** a `workflow` scenario (asks, then runs as `local_workflow`), and TaskCreate / Get / List / Update behind the env name. V1 recorded the Workflow card and the task tool shapes; a Workflow that runs (its task frames) is left for V2.
- **Merge:** two mechanical conflicts. `ChatView.svelte`'s header comment is merged. `scripts/ui-snapshot.mjs` adds W3-01c's two live scenarios next to phase B's `layout-*` ones, and the `ide-*` scenarios stay removed with the dev IDE mock.

Merged: W3-13 phase B (8f5face), the IDE layout built: title-bar tabs, the context panel and the bottom panel (report: [reports/w3-13b.md](reports/w3-13b.md); ide-layout.md "Phase B, as built"). Gate green (12/12). W3-13 is done.
- **Title bar = tab strip:** the chat tab comes first, with state, title and a chevron for the chat menu. The project's file and diff tabs follow at 28 px with 12 px text, then "+" for a new chat and a search icon. The chat header row is gone; its items, plus the new Session details, live in the chat tab's menu.
- **Tabs per project:** switching project swaps the whole strip and coming back restores it. "Open in a new tab" or a middle click keeps a second chat as a tab.
- **Context panel** (Ctrl+Alt+B): a chat section (Activity, Changes, Todos, Usage, Extensions, plus Plan and Folders when present) above a project section (Files). Both fold and resize, and the panel floats under 1100 px. Files uses W3-06a's commands. Paths in tool rows and code spans open as tabs, with an Edit opening at its first added line.
- **Bottom panel:** W3-15's terminals under the centre only, with the height kept per project and a Maximize button. Esc interrupts only from the chat on screen.
- **Registries for later WPs:** `CENTER_TAB_VIEWS` (W3-14 swaps `file`, W4-03 `diff`) and `PROJECT_VIEW_VIEWS` / `PROJECT_VIEW_SHOWN` (W4-04 `git` and `gitRepo`, W4-05 Search). `ide-program.md` rows now say "context panel" instead of "sidebar view".
- **Limits:** the file view is read-only and capped at 5,000 lines until W3-14. A tool row's path link is mouse-only. Ctrl+Shift+G and Ctrl+Shift+F stay inactive until W4-04 and W4-05.

Merged: W3-12 (7ca84da), branch a chat in the same account (report: [reports/w3-12.md](reports/w3-12.md); contract: chat-structured.md §20). Gate green (12/12) at e20e00c.
- **Entry points:** "Branch chat" in the chat menu (`HEADER_MENU_ITEMS` `branch`), "Branch from here" on the latest user message, and "Branch chat" in a terminal-era chat's footer. Each opens `BranchDialog.svelte`, which names the chat's own account as text with nothing to pick (C5) and carries the approvals sentence. Nothing runs before its button.
- **`session_branch`:** checks that the source is quiet, the account and sign-in are the same (T10), the transcript is in the profile's own folder, the worktree is usable and the folder is trusted. It stores a new row of the same profile with `parent_session_id` and `Session.fork`, launches it on the same click, and removes the row on any refused launch. Bypass becomes Manual. No migration: the fork origin is JSON in `sessions.data`.
- **Launch:** the first launch passes `--resume <parent> --fork-session --session-id <own>`. Nothing is copied or staged (C2), and only the branch's id is locked, so the parent may keep running. An init guard keeps the assigned id, adopts another new id, and stops a CLI that kept the parent's conversation (`forkFailed`, marked on the origin).
- **Lineage:** `session_lineage` (parents oldest first, at most 8, a stub for a deleted parent) and `session_lineage_events` (a parent's events up to its fork point, by reference). The branch's view shows them under "From “<title>”" and "Branched · <time>". The sidebar gets a fork glyph.
- **Tests:** the parent transcript's SHA-256 is unchanged in every runtime test (`runtime-tests/tests/structured_branch.rs`); C5 is checked by a source scan. `capabilities.fork = true`; `fork_into` (another account) stays for W4-09. V2 confirms the six `// shape:` points.
- **Gate fix (e20e00c, `fix(lsp)`):** W4-12's `server_env` copied Windows' hidden per-drive `=C:` entries, which the pipe spawn refuses. So `monolith-lsp-manager`'s host tests failed 6 of 6 from PowerShell, and the desktop's process-environment fallback could fail a server launch the same way. The builder now drops names that are empty or contain `=` or NUL, as the adapter does, with a unit test that injects `=C:`.

Merged: W3-02a (6da033d), what a chat loaded and MCP sign-in (report: [reports/w3-02a.md](reports/w3-02a.md); contract: [design/extensions.md](design/extensions.md); ADR 0009 updated, D1 built for the Extensions views). Gate green (12/12).
- **What a chat loaded:** init and `initialize` keep MCP servers with their source, loaded plugins (the bridge marked `own`, its path dropped), plugin errors, skills, agents, command origins and the session catalog (`sessionCatalogChanged`). Tools map to their server, including plugin servers.
- **MCP status (D1):** `mcp_status` goes out only from an open Extensions view, on open and then at 2, 5 and 15 s while a server is pending, never after 20 s. `McpServerView` never carries `config`; error texts are scrubbed of config values.
- **Clicks:** Turn off / Turn on (`mcp_toggle`) and Reconnect, each followed by one status read. Both are refused before any write for an unknown or policy-locked server.
- **MCP sign-in:** `claude mcp login <name>` in browser mode or the console fallback. A project or local server signs in only in its trusted folder, any other server in the profile's `login` folder. The reconnect afterwards uses the same click. The account's CLI lock is not held during the browser wait.
- **IPC and UI:** `session_extensions_view`, `session_mcp_toggle`, `session_mcp_reconnect` and `session_mcp_sign_in`, all in the ACL list. An Extensions tab, a Session popover section, a composer chip that sends nothing, and policy marks (C8).
- **Tests:** `runtime-tests/tests/structured_extensions.rs` (10 tests, stdin counted; config values reach no event, file or log), `lib/extensions/extensions.test.ts`. V2 checks the `mcp_status` shapes, `mcp_toggle` persistence and `claude mcp login`'s exit codes.

Merged: W4-12 (e71ded2), the language-server manager, per the user's decision U2 (report: [reports/w4-12.md](reports/w4-12.md); contract: [design/lsp.md](design/lsp.md); ADR 0014, accepted). Gate green (12/12).
- **New crate `monolith-lsp-manager`:** an embedded, reviewed catalog of 17 entries with pinned versions, sizes, SHA-256 or npm integrity, licences and per-entry host allowlists. Node.js is the only runtime it downloads; Java comes only from the user's install.
- **Network (C12):** only on a click (`UserClick`) or the opt-in daily update check, which is off by default and never installs. `ureq` over SChannel, HTTPS only, redirects checked hop by hop, Anthropic and OpenAI hosts refused. Settings, the prompt, detection and hosting make no request.
- **Verify and store:** every download is checked before extraction, extraction is hardened (zip-slip, links, reparse points), and npm runs only as `npm ci --ignore-scripts` from a shipped lockfile. Launch files are hashed against `install.json` before each first start (`tampered`, then Reinstall).
- **Hosting:** `lsp_start` needs the folder's Monolith trust and a confirmed launch per server, folder and command line (L16). Each server is a pipe child in its own job with the user's environment minus the Appendix B families. W4-10 owns the dialog and the lifecycle.
- **IPC and UI:** 17 `lsp_*` commands in the ACL list, Settings › Language servers, and `ServerPrompt.svelte` for W3-14 (Download and use / Use installed / Not now / Never).
- **Docs:** threat rows ADR 0003 T29-T32 and ADR 0014 accepted (24587bc). The browser-pane rows now start at T33.

Merged: W3-13 phase A2 (28bf0e4), the IDE layout revised after the user's review (report: [reports/w3-13a2.md](reports/w3-13a2.md); note: [design/ide-layout.md](design/ide-layout.md), "Changes from A"). Gate green (12/12). No product code; phase B deletes the dev-only mock.
- **Layout:** the left sidebar is projects and chats only. A context panel on the right has two stacked sections: Chat (Activity, Changes, Todos, Usage) above the project (Files, Git, Search). No splits. Paths in tool rows and code spans open a preview tab at the changed line.
- **Git:** finds the root repo, nested repos up to 4 levels, submodules and worktrees (local only). The panel lists each repo, and each repo's full view opens as a `repo` tab.
- **Tabs:** compact sizes, with title-bar tabs at 28 px and 12 px text; `9-tabs-2x.png` shows before and after. The nine PNGs replace phase A's six.
- **Decisions:** the user approved the A2 mocks (user-decision rows of 2026-11-24). The per-repo Git tab with a commit graph went into W4-04's scope in `ide-program.md` (3cb141b).

Merged: W3-15 (0e041e0), the terminal panel, per the user's decision U3 (report: [reports/w3-15.md](reports/w3-15.md); ADR 0013, accepted; ADR 0008 stands). Gate green (12/12).
- **Shells:** PowerShell 7, Windows PowerShell, cmd, Git Bash (beside the located `git.exe`, never `bash.exe` from `PATH`) and WSL (only when installed), all found by absolute path. They run in a kill-on-close job, and the app's exit ends them all. At most 32 shells. Setting `terminal.defaultShell`.
- **IPC:** 7 commands (`shells_detect`, `shell_open`, `shell_write` with a cause, `shell_resize`, `shell_close`, `shell_attach`, `shells_list`), all in the ACL list. They are separate from the sign-in `terminal_*` commands; the shared parts moved to `termio.rs`.
- **Input (C4):** every write names its cause (key, paste, pointer, reply). A fake reply is refused with `notAReply`, and a per-shell counter records each cause.
- **Environment and output:** the user's default block plus `TERM_PROGRAM=Monolith` only. Scrollback stays in memory (a 1 MiB core ring replayed without queries on re-attach) and is never written to disk or logs. OSC 52 is write-only.
- **UI:** Ctrl+` toggles a bottom panel (`BOTTOM_PANELS`, hidden at every start, lazy) with tabs, up to 4 split panes, Find, Clear, Kill and a compact 28 px strip; Settings › Terminal. W3-13 phase B owns and may move the region.
- **Threat rows:** ADR 0003 T25-T28, "Shell PTYs" (proposed), added in d6d9d1a. The browser-pane rows take T33 onward, after W4-12's T29-T32. Measured: a 100 MB flood keeps the rAF p95 at 6.2 ms.

Merged: W3-01a (22e0f1c), Activity: the line, the tab and per-task Stop (report: [reports/w3-01a.md](reports/w3-01a.md); contract: activity.md "The Activity view"). Gate green (12/12).
- **Runtime:** `PER_TASK_STOP_AFFORDANCE = true`, so every structured `initialize` declares `perTaskStopAffordance` and Esc's interrupt ends only the turn; background agents and workflows keep running. There are no new event kinds and no new commands.
- **Activity line** above the composer, which replaces the Working tail row: waiting, running command, agent, thinking, writing, compacting, retrying and queued states, with "Run in background" after 2 s and background counts that open the tab.
- **Activity tab** (first in `PANEL_TABS`; the panel still opens on Changes): Now, a Running tree by `parentTaskId`, Scheduled (display only), Finished (last 50). Each row has Stop (an agent asks first and names its children), Output (a tail, refreshed only while visible) and Show in chat. Stop all is behind a confirm.
- **After Esc:** a "N background tasks keep running" note with Stop all replaces W2-10's Esc confirm; a process without the flag still gets the confirm. The chat menu's Stop confirm offers End process. Footers of CLI-started turns say why they ran.
- **Tests:** `lib/activity/activity.test.ts` (14 tests); runtime `esc_leaves_background_agents_running_with_per_task_stop`; `perf-activity` (20 tasks) rAF p95 6.2 ms.
- **Merge:** two mechanical conflicts. `dev/mocks/activity.ts` keeps W3-01a's `taskOutput` and drops `cancelQueued`, which W3-08 moved to `mocks/lifecycle.ts`. In `chat-structured.md`, W3-08 keeps §18 and W3-01a's section becomes §19. V1: with the flag an interrupt spares a background shell; a background agent during an interrupt is left for V2.

Merged: W3-08 (0e3094a), chat lifecycle and session actions (report: [reports/w3-08.md](reports/w3-08.md)). Gate green (12/12) at 7631ea4, after a test fix.
- **Chat menu (`lifecycle` slot):** Compact now… (sends exactly `/compact [focus]`), Recap, Copy session id, Export as Markdown…, Archive / Unarchive, and Delete…. The delete dialog says Claude Code keeps its transcript until its own cleanup. Chat rows get hover Archive and a ⋯ menu, and an Archived section. A typed `/goal` shows a goal chip.
- **IPC** (all in the ACL list): `chat_rename` now sends `rename_session` to a running CLI and stores `chatRenamed` (closes the "no event carries the stored title" follow-up). New: `session_archive`, `session_delete` (stops a running chat first; removes the row, events, cards, search text, attachments and options; never the CLI transcript), `session_export_markdown` (the system save dialog; hidden characters as ⟨U+…⟩ tokens; capped at 8 MiB) and `session_send_now`.
- **Queue:** Take back is W2-10's `session_cancel_queued`. Take back and Send now both write through one path, `ChatShared::withdraw_queued`. `messagesCancelled` gains `reason: "takenBack" | "sendNow"`. Send now resends with `priority: "now"`.
- **ControlClient:** `rename_session` and `cancel_async_message` are `UserAction` requests with their own requirement arms, since no init capability names them. V2 confirms the receipts.
- **Test fix (7631ea4):** W2-10's `a_process_that_outlives_its_input_is_finishing_background_work` failed in the gate and in 1 of 3 solo runs. It called `close_idle` before the CLI's `session_state_changed idle`, which may follow the result. It now waits for that frame and keeps every assertion; 8 of 8 solo runs and 3 of 3 runs of its file passed.

Merged: W3-13 phase A (9cc5183), the IDE layout proposal (report: [reports/w3-13a.md](reports/w3-13a.md)). Gate green (12/12). No product code.
- **Note:** [design/ide-layout.md](design/ide-layout.md) with six mock screenshots in `docs/design/ide-layout/` (chat, files, split, terminal, narrow, git).
- **Recommended model:** the title bar is the window's one tab strip, with the chat as the pinned first tab. The chat header row folds into the tab and the composer chips. A split is a joined pair of tabs. The sidebar gets a Chats / Files / Search / Git switch. The right panel stays on file tabs, and the bottom panel is hidden at start.
- **Open questions for the user:** chat tabs (one pinned tab that follows the sidebar, or one tab per chat), the header row (remove it, or keep a slim meta line), and splits (a joined pair, or VS Code editor groups).
- **Mock:** a dev-only mock in `apps/desktop/src/lib/dev/ide/`, loaded with the dev-mock flag `ide:<scene>`, plus ui-snapshot scenarios `ide-*`. `check-dev-mocks` finds none of it in the build. Phase B deletes it.
- **For phase B:** limit window-level Esc to a visible chat tab; the header ui-snapshot scenarios move to the chat tab; `HEADER_BADGES` and `HEADER_MENU_ITEMS` keep their names.

Merged: W3-06a (f4738b8), the workspace service and the `monolith-fs` protocol (report: [reports/w3-06a.md](reports/w3-06a.md); ADR 0012 file access; ADR 0003 T18 marked). Gate green (12/12). Nothing is visible to the user yet; W3-06b, W3-14 and W4-05 build on it.
- **New crate `monolith-workspace`:** roots per chat (project or worktree, `chatCwd`, `--add-dir` folders, attachments read-only) and per project (the project and its live worktrees). A path guard denies the data root (except `worktrees\`), `%APPDATA%\Anthropic`, the config folders, `%USERPROFILE%`'s `.config.json` and the credential names. Reads cover text (encoding detection, 64 MiB), ranges, line indexes, CSV pages and thumbnails, plus one watcher per root. The file operations are Windows-only.
- **IPC:** 15 commands (`ws_*`, `fs_*`, `open_external`), all in the ACL list. Errors carry an `FsErrorCode` and never a path.
- **Protocol:** `http://monolith-fs.localhost` answers only the `main` webview. Every response carries the sandbox CSP and `nosniff`. Range parts are capped at 1 MiB and whole bodies at 32 MiB. Refusals are a bare 404. The app CSP adds the protocol to `img-src`, `media-src` and `font-src`.
- **`open_external`:** VS Code, Cursor and Zed through their registered URL handlers, Explorer through `SHOpenFolderAndSelectItems`. The default app refuses folders and executable or dangerous types.
- **Tests:** `tests/hostile.rs` (14 cases). The symbolic-link and 8.3-alias cases are skipped on this machine, since Developer Mode is off. Other measurements: idle CPU 0.0 ms in 5 s with three watched roots; a 1 GiB log indexed in 164 ms (release); no paths in logs at TRACE.
- **Licences:** new crates (notify, chardetng, encoding_rs, ignore, csv, infer, resvg/usvg, tiny-skia) pass `deny` with no new exceptions.

Merged: W3-05 (7463fb8), context ring, Usage tab, effective effort and plan limits (report: [reports/w3-05.md](reports/w3-05.md); ADR 0009 updated, D1 built for the Usage views). Gate green (12/12).
- **ControlClient:** the Usage views reuse W2-10's `ViewOpen` grant (1 s floor) plus a per-process `ViewLedger`. `get_context_usage` and `get_settings` go out at most once before the first finished turn and once after each one. `get_context_usage` is always `detail: "summary"`. `get_usage` is sent only by the "Check plan usage" click.
- **Events:** `contextUsageReported` (the reserved `contextUsageUpdated`, renamed), `planUsageReported`, `turnCompleted.contextWindow`, and `agentText.contextReport` / `usageReport` for typed `/context` and `/usage`.
- **IPC** (`sessions/usage.rs`, in the ACL list): `session_usage_view`, `session_check_plan_usage` and `profile_plan_limits`. Plan limits are kept per profile in `profile.limits.<id>` in the settings store, not in the `rate_limits` table; W3-11 should confirm this source for the status bar. New setting `chat.showCostEstimate`, off by default.
- **UI:** a context ring in the composer chip slot (amber at 90%, sends nothing itself). The Usage tab shows the breakdown, the effort line with "capped at …", tokens including thinking, and the plan limits with "as of" and "Check plan usage". `/context` and `/usage` answers render as tables. The cost appears in the turn footer only with the setting on.
- **Tests:** `runtime-tests/tests/structured_usage.rs` counts stdin writes on the fake; `lib/chat/usage.test.ts`. W3-04's C5 test now allows the Usage tab's "Check plan usage" button.
- **For V2:** `get_usage`, and the `context_usage` / `usage_report` fields. V1 recorded `get_context_usage` and `get_settings.applied`.

Merged: W3-04 (bfbd333), per-chat accounts (report: [reports/w3-04.md](reports/w3-04.md), contract: [design/accounts.md](design/accounts.md)). Gate green (12/12).
- **Resolving a chat's account** (`resolveAccount`): the draft's pick, the project default, the longest matching folder rule, the project's last used account, `ui.defaultProfile`, then the first signed-in account. Only removed or unknown accounts are skipped. No usage, limit, error or running state is an input. A composer pick never sets the global default.
- **IPC** (new `accounts.rs`, in the ACL list): `account_settings_get`, `project_set_default_profile`, `account_rules_set` (at most 100 rules), `profile_set_kind` (personal or organization, ZDR, HIPAA) and `session_terminal_command` (PowerShell, cmd and Git Bash lines, with `lockHeld`). Settings keys are `profile.meta.<id>`, `accounts.rules` and `accounts.projectDefaults`.
- **Adapter:** the stored `accountPlan` event carries the plan from `initialize.account.subscriptionType`, checked against `[a-z_]{1,32}`; nothing else of `account` is read. `processStarted` gains `profileId`.
- **UI:** an account chip in every composer with a reason line; the project-default checkbox; a folder-rules editor; the kind dialog; sidebar avatars only with two or more accounts. A signed-out pick is kept, and Send reads "Sign in to <account>".
- **C5:** `lib/accounts/c5.test.ts`. "Continue in another account…" appears only in the chat chip and the header slot, and is disabled until W4-09.
- **Deviations:** project defaults live in the settings table, not in a `Project` field. The project row's default avatar and a project "Default account ▸" menu are not built yet.

Merged: ide-program-2 (2c4023b), docs only. Revision 2 of [design/ide-program.md](design/ide-program.md) records the user's answers to U1-U5, adds W4-12 (the language-server manager) and makes W3-13, W3-14 and W3-15 ready to dispatch. Fast gate green (8/8) at 2c4023b.

Merged: W3-03b (02b2a1a), bypass in any folder, per the user's decision of 2026-11-24 (report: [reports/w3-03b.md](reports/w3-03b.md)). Gate green (12/12).
- **Adapter:** `place_block` now refuses only a removed worktree's chat (`worktreeRemoved`); any other folder passes, the project's own checkout included. `notWorktree` and `notMonolithWorktree` are gone.
- **Unchanged from W3-03:** the per-chat opt-in confirmed in the dialog each time, never a default, the policy pre-check with the CLI's refusal authoritative, `--allow-dangerously-skip-permissions` only with the opt-in, `--dangerously-skip-permissions` / `defaultMode: bypassPermissions` / `skipDangerousModePermissionPrompt` forbidden, the transparent restart, and the end on a runtime-file change.
- **UI:** the dialog leads with "Claude can change or delete anything in this folder…" and, outside a worktree, recommends a worktree chat in one line. The home composer's row stays disabled.
- **Docs:** ADR 0011 amended (title "Bypass permissions per chat, in any folder", file name kept), brief §3 hard constraint 7 rewritten, roadmap D2 superseded.
- **Tests:** `structured_bypass.rs` inverted and extended (6 tests); the live check ran on a plain project chat with fake-claude.
- **For V2 (W3-09):** the real-CLI checks are listed in the report and no longer need a worktree.

Merged: W2-10 (fdf9bbc), background work, task controls and the close rules. Gate green (12/12).
- **Task events:** `task_started`, `task_updated` and `task_notification` map to `taskStarted`, `taskUpdated` and `taskEnded`, keyed by task id with run ids, parent and spawn depth; `task_progress` and `tool_progress` are transient and coalesced into frames at least 16 ms apart. `subagentBackgrounded`, `scheduleChanged` (wakeups, crons), `sessionStateChanged`, and turn `origin` for injected turns.
- **D7 (1):** `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` joins every structured launch; the Appendix B poisoned-environment test expects it.
- **Close rules (BT-14, BT-10 automatic part):** `CloseFacts` covers ambient and registry tasks, pending jobs, unknown schedules and the CLI's state. A held idle ceiling gives one `idleCeilingHeld` note per hold. At the profile cap the oldest closable chat of the same account is evicted inside the user's click (`chatEvicted`, with the approvals sentence). `ensure_running` refuses with `backgroundWork` after 2 s.
- **Controls (click only, or the new `ViewOpen` grant, ADR 0009 updated):** `session_stop_task`, `session_background`, `session_task_output` (a passive tail of the output file, else `get_task_output` at most every 2 s) and `session_cancel_queued`, all in the ACL list. `perTaskStopAffordance` stays behind `PER_TASK_STOP_AFFORDANCE`, off until W3-01a.
- **UI:** Esc, the composer's Stop and the chat menu's Stop open StopConfirm while background work runs; it lists what ends and writes nothing until Stop all or Cancel. A background agent's block has a minimal Stop; the C5 test covers the new notes.
- **fake-claude and tests:** task frames, controls, wakeup fires, crons and peer turns; `runtime-tests/tests/structured_tasks.rs`; the `live-bg` ui-snapshot scenario.

Wave 1 merged (30502e6, task/p3-wave1):
- model catalog from `initialize.models` (Fable listed), stored per profile (`profile_models`);
- effort and Ultracode, live through `apply_flag_settings` (`session_apply_settings`) with a `get_settings` readback;
- Auto mode, plus a disabled Bypass row ("only in isolated worktree chats");
- always-allow with a user-picked rule scope (deviation from brief §8.4, recorded in chat-structured.md §3);
- the working indicator survives approvals;
- live thinking and output token counters;
- the sidebar tree;
- dev raw capture (`MONOLITH_DEV_CAPTURE=1`, debug builds only);
- BT-01, BT-02, BT-03, BT-12 (UI), CU-04, CU-06, CU-07, CU-09, CU-12, CU-14, CU-15, E2, E5, E6, E7;
- `cookie` 0.18.3 for RUSTSEC-2026-0594.

Wave 1 open items:
- a tool waiting for approval still shows "Running" (E8, W2-05); cards open with the full input (CU-21, W2-06);
- a queued message folded into the running turn renders after that turn's footer;
- the home composer keeps an effort level the newly picked model lacks;
- exited chats show a green "done" check (W2-07);
- the real-CLI checks in chat-structured.md §7.1 (catalog, `get_settings` shape, `apply_flag_settings`, Auto under the stdio host, re-scoped rule destinations, `thinking_tokens` frames) were answered by V1, except AskUserQuestion under Auto (not tested) and the Auto classifier's notice (V2).

Roadmap decisions §9, taken by the lead under the user's delegation (2026-11-22 rows below), with the proposed defaults:
- **D1:**
  - (a) Read-only control requests are sent without a separate click only on these triggers:
    - while a panel, tab or popover the user opened is visible;
    - an explicit 500 ms hover;
    - at most one request after each finished turn while that view is open.
  - Never from always-visible chips, from hidden chats, or on timers. `get_usage` is sent only on "Check plan usage".
  - (b) No launch-config request. The thinking display uses the launch flag only.
  - The ADR is drafted in W2-00a and accepted at its merge.
- **D2:** bypass stays as hard constraint 7 says: Monolith worktree chats only, per-chat opt-in (W2-11, then W3-03). Superseded by the user on 2026-11-24: bypass in any folder (W3-03b).
- **D3, D4, D5:** the proposed defaults:
  - per-chat accounts with "Continue in another account…";
  - browser identities and cookie rules;
  - CLI-driven extension installs.
- **D6:** done. On 2026-11-24 the user signed in `spike-a` and `spike-b`, both claude.ai. Its V1 part is used up (W2-02).
- **D7:** env additions and launch flags:
  - (1) `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` for structured chats;
  - (2) `CLAUDE_CODE_STARTUP_FAILURE_RESULTS` unchanged;
  - (3) TODO tools behind a per-profile switch, off by default;
  - (4) SDK file checkpointing behind a per-profile switch, off by default, with an Appendix B amendment in its ADR;
  - (5) `--thinking-display summarized`: V1 confirmed the flag is accepted (thinking text seen on Haiku 5.5, not on Opus 5.5); flipped in W2-02F;
  - (6) `--resume-session-at` only on a rewind click after V3.
- **D8:** the user's daily app stays on `%LOCALAPPDATA%\Monolith-dev`. Agents use per-worktree data roots and other ports (W2-00b), with fake-claude only.
- **U5 (IDE program, [design/ide-program.md](design/ide-program.md) §5):** no LGPL exceptions.
- **Language servers (W4-12):**
  - "Check for language-server updates when Monolith starts" stays, off by default. It is opt-in, which is consistent with C12.
  - bash-language-server stays in the catalog with a licence warning, because one dependency is BlueOak-1.0.0, as TexLab and Eclipse JDT LS carry theirs.
- **Portability (2026-11-24):**
  - The first port is macOS (the user said "на мак и другие платформы"; the order stays open to the user), then Linux.
  - The browser pane on macOS and Linux starts as option E of [design/portability.md](design/portability.md) §9: the native webview for viewing, with agent tools there limited to navigate, screenshot and read text. Windows keeps the L13 plan. The user may override.
- **Dev CSP (SEC-01):** done at e131a35. Vite sends the shipped `csp` in dev; `devCsp` is gone.
- **Extension library (W4-06):** ADR 0021 is accepted; it records D5, which the lead adopted under the user's delegation. The all-or-nothing policy lock is acceptable for now.
- **`@` picker (W4-05, V1 F7):** done in W2-02F. The picker moves to the W4-05 index for file suggestions. The CLI's `file_suggestions` is empty for about 2 s and then lists synced-skill paths that contain account and organization ids.
- **Language servers in the editor (W4-10):** ADR 0020 is accepted. `happy-dom` is accepted as a test-only dependency. No further live server downloads for now.
- **`apiKeySource` (W2-02F):** 2.1.331 sends none in `initialize`, so a wrong source is refused only at the first init, after the first message. The lead takes that as enough for ADR 0008 (note there, open to the user's override): the pre-spawn `claude auth status` check, the stripped environment and the refused project `apiKeyHelper` stand before it.
- **MCP library (W4-07):** ADR 0024 is accepted. The library has no live run against the default login, a project scope or a managed policy.
- **Previews (W5-05):** OpenEXR stays; its 7 crates are on the allow list. No 7z, JPEG XL, HEIC, RAW or RAR for now: they need a newer `rust-version`, `jxl-oxide` or LGPL decoders.
- **3D viewer (W5-04):** "Open in FreeCAD" stays as built (it opens the file); the §2.8 wording "converts" changed to match U5. The rest becomes W5-04b.
- **Browser pane (W4-08b):** a click on an HTML file keeps the scriptless preview, and "Open in browser" runs it; "Load from the web" takes named hosts only; a new browser tab uses the chat's account identity, else the clean one; "Keep cookies?" is asked once after the account identity's first page.
- **Browser pane engine (W4-08a):**
  - One WebView2 environment per browser identity, as built and per brief §9.6, not a shared `wv2` folder with profiles. Cost per identity: about 180 MB private and 21 MB on disk.
  - Vendor hosts (Anthropic, OpenAI) are blocked as subresources in the pane too, so a user's page cannot call them from there (C12, D4).
- **Browser pane (S8):**
  - Engine: option C (own WebView2 controllers, in-process CDP, no port), the L13 plan confirmed by S8. The ADR is written in W4-08a.
  - Interface: a `BrowserEngine` trait with capability flags from the start, because of the macOS and Linux port.
  - Local pages: "Open in browser" uses our own handler with the ADR 0012 guard, a CSP and a request filter, never folder mapping. Local pages are offline by default.
  - WebView2 runtime component downloads stay on (default): they carry the certificate and tracking-protection lists, and turning them off would weaken security. This is the lead's default, open to the user's override: S8's decision 3 says "Ask the user", suggests the opposite default and names C12, and the user has not answered.
  - Hidden rendering: a hidden tab hides only its HWND, and agents see screenshots only while the tab is shown. L14 stays.
  - Real CLI: S8's R1-R7 (2 haiku turns, within D6's S8 budget) go to the V2 run (W3-09). R8 (administrator rights) is dropped.
- **Review queue (W4-03):** what its report lists as not built becomes W4-03b; it did not block the merge.
- **Git (W4-04):** no `gix`. The user's own `git.exe`, through `monolith-git`, stays the only git engine; it is fast enough (10k commits: rows after about 850 ms, normal scroll p95 6.2 ms). The rest of W4-04 becomes W4-04b.
- **Attention (W3-11):**
  - Notifications for a chat that was never renamed say "Chat in <project>", not the prompt's first line. This is a privacy default, because Windows can show toasts on the lock screen.
  - Debug builds make no registry write for the notification name, so dev toasts show "Windows PowerShell". The release installer registers the app's AppUserModelID (follow-up for W6-05).
  - The policy badge moves from the title bar to the status bar.
  - The status-bar wording "CLI updated · re-verify" is accepted.
- **Editor (W3-14):** the editor opens text files up to 20 MiB (`LARGE_TEXT` raised from 4 MiB). This matches the W2-14 measurement that the plain editor holds at least 21 MB.
- **Previews (W3-06b):**
  - Markdown, JSON and CSV open rendered; with a line number they open as source.
  - `file_suggestions` is a D1 read, floored at 100 ms per process and debounced 150 ms in the UI.
- **Permissions (W3-07):** the card link reads "View rules…", because the view is read-only (L2).
- **`/` menu and chips (W3-02c):**
  - Agents get a source chip only after a Usage view was read, as the D1 rule implies; accepted.
  - The 96-command `/` fixture is synthetic; V1 captured the real list (a1-control, 57 commands), and W2-02F tests it (F12).
- **MCP sign-in (W3-02a):** `claude mcp login` does not hold the account's general CLI lock, so the browser wait does not block launches. Instead, a sign-in never runs at the same time as another sign-in of the same account, whether `mcp login` or `auth login`. W3-02b built the missing half: the account sign-in waits for a running MCP sign-in.

Merged in wave 2: W2-00b (52a3248), covering:
- split UI files (events, i18n, dev mocks) with registries;
- slots for the composer, header, sidebar, title bar, settings and card variants;
- session sub-stores;
- `MONOLITH_DEV_PORT` and `MONOLITH_DEV_CDP_PORT` for agents' apps (CLAUDE.md dev loop).

The activity sub-store lives at `stores/activity.svelte.ts`, not at W3-01a's `lib/chat/activity.svelte.ts`.

Merged: ide-program (cd015c8), docs only. The IDE program is at [design/ide-program.md](design/ide-program.md), which proposes the new IDE work packages W3-13, W3-14 and W3-15. Fast gate green (8/8) at cd015c8.

The lead fast-forwarded `stable` to 22a76f6.

Merged: W3-03 (b08e528), bypass in Monolith worktree chats (D2), ADR 0011 (accepted). Gate green (12/12).
- **Launch flags** (`bypass::place_block`): `--allow-dangerously-skip-permissions` only for an opted-in chat in a registered, not removed Monolith worktree where no readable scope sets `permissions.disableBypassPermissionsMode`; `--permission-mode bypassPermissions` only with that flag and the chat's last pick; `--dangerously-skip-permissions` never.
- **Opt-in:** per chat, stored apart from ChatOptions (`chat.bypass.<id>`), set only by the click-only `session_set_bypass_opt_in`, restored on reopen and replayed in `replayDone`. A new chat never starts with it or in Bypass.
- **Switching:** `set_permission_mode bypassPermissions` needs the opt-in and goes through the ControlClient as a user action. A process without the flag takes the pick at the restart for the next message. A runtime-file change ends a bypass chat.
- **UI:** the Bypass row is disabled with its reason (not a worktree chat, worktree removed, policy) and opens Monolith's dialog each time. The chip shows the shield-off glyph with a red outline, and the header, sidebar row and title bar carry badges.
- **fake-claude:** the allow flag, its refusals and `FAKE_CLAUDE_BYPASS_DISABLED=1`. The refusal texts are marked `shape:` until V2. The acceptance test is `runtime-tests/tests/structured_bypass.rs`.

Also merged: W2-05 (8dc3369), timeline and tool rows. Gate green (12/12).
- **Tool rows:**
  - E8: a row reads "Waiting for approval" while its card is open.
  - E3: provisional "Writing <tool>… KB" rows.
  - E7: turn timers.
  - E10: named rows (workflow, skill, schedule, worktree, notify, checklist, …).
- **Denials without a card:** `EventKind::PermissionDenied` renders as "Denied by auto mode / by a rule: <tool> · <reason>".
- **Notices and notes:**
  - the classifier-charges notice appears once per chat (`classifierCharges`);
  - warning notes collapse repeats, and edits are grouped;
  - web rows show the query and links.
- **Bug fixes:**
  - CU-18: entity decoding without `innerHTML`;
  - CU-11: `{#key}` reset on chat switch;
  - CU-20: a failed attach offers Reload;
  - CU-22: the log is focusable, with a polite live region;
  - BT-12: the error state after exit.
- **New tests:** `lib/c5.test.ts`, a C5 render test plus a source scan.

Also merged: W2-07a (b5db7ef), composer and chips. Gate green (12/12).
- Honest chips:
  - the CLI-reported state, a spinner while pending, rollback on refusal, the nextStart note;
  - options are saved only on `applied: now` or for a stopped chat;
  - `session_options` restores them on open.
- `session_send` returns `itemId`, so bubbles match by id.
- The Fable confirmation asks once per chat and once per home draft. It is keyed on the alias, catalog ids and `claude-fable-*`, and has no credits action.
- Session popover; a read-only account chip; home chips with labels; the `/` menu as an ARIA combobox.
- BT-05 banners; the Office paste keeps text.
- UI test locators must find the message box by its label, not by the `textbox` role.

Also merged: W2-11 (772d974), isolated worktree chats. ADR 0010.
- New crate `monolith-git`. It finds the user's `git.exe` once, from absolute `PATH` entries and the usual install folders. Output is porcelain only; it never fetches, commits or pushes.
- Location `<MONOLITH_HOME>\worktrees\<repo-hash>\<name>` (`LOCATION` flips to in-repo after S3), branch `monolith/<name>`.
- Create needs project trust before any hook runs. The dialog names the `post-checkout` hook, and the worktree folder asks for its own trust.
- Copies `.worktreeinclude` files, never the §3.2 names.
- `PORT` / `MONOLITH_PORT_RANGE` per worktree (C3 rationale in ADR 0010).
- Main-checkout Edit/Write deny rules go into `--settings` and `--disallowedTools`.
- Removal follows the BG-56 checks. Links go first: git 2.51 `worktree remove --force` follows junctions.
- Migration 0004.

Also merged: W2-06 (merge at c91661a^), cards and approvals.
- Cards carry the CLI's reasons: `matchedAskRule`, `mcpServer`, `requiresUserInteraction`, `agentId`.
- Hidden and zero-width characters show as ⟨U+…⟩ tokens, and the card opens on Deny. The set is shared with Rust (`fixtures/unicode/hidden-chars.json`).
- Deny with a note; Deny and stop (`interrupt: true`).
- Big diffs: LCS in a worker, 400 rows then "Show all", no long tasks.
- Plan approval with a mode choice, and a Plan tab.
- The chat Folders list as `--add-dir` (`session_remove_folder`, `foldersChanged`).
- `QUESTION_FREE_TEXT_VERIFIED` is true since W2-02F.

Also merged: W3-00 (early), webview hardening.
- An app ACL manifest grants every app command only to the `main` webview. **New rule: every new command goes into `ipc/acl_commands.rs`** (the test names missing ones).
- `webview_env::check_secondary_environment()` guards any non-main WebView2 environment.
- `asset.localhost` is gone from the CSP.
- ADR 0003 T16-T24 (proposed). The browser-pane rows move to T33+ (T25-T28 went to the shell PTYs at the W3-15 merge, T29-T32 to the language servers at the W4-12 merge), so W4-08b's references need renumbering.

Also merged: W2-04 (05c15e8), stream mapping and control fixes. Gate green (12/12).
- **Models:** picking Default sends `set_model` with no value while the chat runs; on resume it passes `--model default`.
- **Changes during a launch:** a model, mode or effort change waits for ready inside the same call, and the spawn re-reads mode and model.
- **Init:** an identical init is a transient `sessionInfo`; only a changed init is stored.
- **Counts:** `usageUpdated` carries the real output count per response.
- **Turn ends:**
  - turns carry `terminalReason`, `queuedTurns` and `modelUsage`;
  - a queued message keeps the chat `working`;
  - Stop sends `cancel_queued`, and the cancelled bubbles are marked;
  - an interrupted partial is kept as final text, marked `interrupted`.
- **Notices:**
  - notifications carry the CLI's text;
  - model-refusal fallback and retracted messages;
  - `session_writes_lost` and `settings_not_in_effect`, which stop the chat;
  - `cliVersionChanged`, once per profile and version.
- **Thinking display:** the "Show thinking summaries" setting sits behind `THINKING_DISPLAY_FLAG_VERIFIED`, true since W2-02F.
- **Capabilities:** each profile's last capabilities per CLI version gate requests before the first init.
- **Answers:** user messages carry `priority: "next"`; answers carry `toolUseID` and `decisionClassification`.

Also merged: W2-09 (aa9d4d1), structured tool results and the attachment store.
- **Tool results:** `toolCallFinished.structured {v:1, kind, tool, …}` projects each tool family. V1 recorded Read, Edit, Write and Bash; a foreground Agent, MultiEdit and NotebookEdit still rest on the cached SDK typings.
- **Attachment store:** images are stored by SHA-256 under `<MONOLITH_HOME>\attachments\<profile>\<session>\`, with thumbnails capped at 1024 px and 200 MiB per chat.
  - Eviction removes tool-result originals first.
  - Migration 0003 adds the index.
  - `attachment_thumbnail` returns raw bytes.
- **UI:** user bubbles and tool details show thumbnails after a restart. The `image` crate is built with only the png, jpeg, webp and gif features.
- **Open:** no retention pass calls the attachment purge yet; that waits for the archive pass in W6-01.

**Point 2A reached (2026-11-24): `stable` fast-forwarded to f1bcc54.** Before it, a live smoke of main ran with fake-claude:
- sign-in, project, trust dialog, chat with thinking tokens;
- a permission card with a scope picker, then interrupt.

One finding went to W2-04: the "Interrupted" row renders above the interrupted reply's text.

Also merged: W2-03 (f1bcc54), session lifecycle.
- BT-03/CU-03: two-phase replay with a seen-seq set; transient frames are held until `replayDone`.
- BT-07: `--session-id` while no transcript exists.
- `may_close` (`structured::CloseFacts`) drives the idle ceiling.
- BT-10, click part: `profileCap`, with `profile_idle_chats` / `profile_stop_idle_chats`.
- T10: `Session.startedIdentity` (migration 0002) and `chatIdentityChanged`.
- BT-11, BT-12, BT-15 (quit: all stdins at once, 2.5 s, then the job), BT-16 (`sessionEnded`, `notOpen`), P20.
- fake-claude scenarios: `bgshell`, `watcher`, `wakeup` (`scenarios/work.rs`), `/clear`, `vanish`, `lengthy`.
- Not done yet:
  - The quit dialog's body copy is stale: "the way its terminal would".
  - W2-10 must feed `may_close` the task registry and the schedules.

Also merged: W2-08 (3ff21e5), the trust gate.
- **What the gate now covers:**
  - skill, command and agent frontmatter (hooks, pre-approved tools, injected commands);
  - parent folders up to the repository root, and nested skills to depth 4;
  - `headersHelper` in `.mcp.json`;
  - session mods per chat.
- **The dialog** has two sections: "runs under -p now" and "applies once Claude Code trusts this folder".
- **Re-ask:** the fingerprint `SCHEME = 2` asks every folder once more, with a note.
- **Parser:** `saphyr-parser` (MIT/Apache-2.0); a scan takes about 2 ms.

Also merged: W2-12 (9bd0119), managed-policy detection.
- **Reader:** a read-only policy reader over HKLM, the managed files, HKCU and the project settings. It ranks sources first-wins and keeps values in memory only.
- **IPC:** `policy_view` and the `policy-changed` event.
- **UI:**
  - a Policy badge in the title bar and on the account rows;
  - Auto turns off under `disableAutoMode`, with the `autoOffByPolicy` warning;
  - the remember options hide under `allowManagedPermissionRulesOnly`;
  - the `policyVersionBlocked` refusal.
- **Key table:** `docs/design/policy.md`.

Gate green (12/12) at d5e8b67.

Also merged: W2-07b (b2b48ad).
- Project rows show working, needs-you and failed counts while collapsed. A project expands itself once for a waiting chat.
- An exited chat shows idle, an app exit that cut a turn shows "interrupted", and an unseen result gets a dot (`SessionListItem.interrupted`).
- Account rows list only live accounts with their live sign-in state. The footer reads "Default for new chats".

Gate green (12/12) at b2b48ad.

Also merged: W2-13 (5c5c1d4).
- CU-05: background subagents stay "Running in background" until `taskEnded`, which is now mapped from `task_notification`.
- CU-08: card drafts live in the cards sub-store.
- CU-13: a trust retry resends the retried text.
- fake-claude has a `background` scenario.

Gate green (12/12) at 5c5c1d4.

Also merged: W2-01 (ad192b4). fake-claude now emits 2.1.330's shapes F1-F11 by default, and `FAKE_CLAUDE_LEGACY` and other knobs bring back the old ones. Three runtime tests wait on `until_bt07()` until W2-03 lands. Mapper findings handed to W2-04:
- `usageUpdated.output` carries the `message_start` placeholder (P9).
- An `aborted: true` partial is not marked as interrupted.
- Init now arrives every turn, so `vendorSessionStarted` and the mode signal also arrive every turn (P8/E11, BT-04).
- Result fields `terminal_reason`, `queued_turn_count` (BT-09), `modelUsage` and the uuids are ignored.
- The interrupt receipt's `cancelled` and `still_queued` are ignored. Stop sends a plain interrupt even though `interrupt_cancel_queued_v1` is offered.
- `status: requesting` (P26) and `command_lifecycle` (E5) are not mapped.
- Capabilities arrive only with init, so before the first message the ControlClient refuses gated requests as `notOffered`. Lead decision: W2-04 gates on the profile's last reported capabilities for the same CLI version until the first init.
- For W2-06: `matched_ask_rule` and `requires_user_interaction` are not on the card yet.
- The `ui-snapshot.mjs` live scenarios still expect todos, which 2.1.330 has no tool for (W2-05).

Also merged: W2-00a (4a9c2e1), and W2-14, the IDE spikes ([spike-ide.md](research/discovery-2026-11-22/spike-ide.md)).

W2-14's main results:
- **Frames.** On Windows, Tauri injects `__TAURI_INTERNALS__` into every frame. Viewer frames must therefore be served by Monolith's own WebView2 handler on a host Tauri does not register (W4-01 acceptance updated).
- **Media and CORS.** Range video seeking and canvas/WebGL CORS pass.
- **Editor.** CodeMirror handles 5 MB with highlighting.
- **Watcher.** Use notify without the debouncer's `FileIdMap` cache, and filter `target`/`node_modules` before batching.
- **Optional, not done.** A private report to Tauri about the frame injection would go to an outside party, so it needs the user's yes.
- Module splits: `stream/`, `structured/`, `sessions/`, runtime tests by area, fake-claude `chat/` with a knob registry.
- One `ControlClient` with Launch / UserAction / ReadOnly classes. ADR 0009 is accepted with D1 (a); the view-open grant arrives with W3-05 or W3-02a.
- 14 reserved `EventKind` variants.
- Design stubs per area.

Gate green (12/12) at c778747.

Running: none (paused).

Rules each resumed agent must get:
- never use `git stash`;
- add new commands to `ipc/acl_commands.rs`;
- merge `main` into its branch before reporting;
- use its own ports and data root (CLAUDE.md dev loop).

Phase 2 summary (merged before wave 1; the gate was green at a2e136a):

Merged:
- **Foundation:** workspace, `monolith-core`, `monolith-store` (SQLite, FTS5), quality gate (`scripts/check.ps1`, `deny.toml`, npm licence check, CI pinned by SHA), fake-claude, scrub-fixtures.
- **Native layer:**
  - `monolith-pty`: own ConPTY host with bundled OpenConsole, OSC 7501 and replay query stripping;
  - `monolith-bridge` + `monolith-relay`: hardened after a security review;
  - `monolith-adapter-claude`: detection, env, profiles, auth, plugin generator, mapper, input gate.
- **Session runtime (PTY transport):** start/resume/interrupt/stop, decision cards, identity pin, in-app sign-in terminal, default-login adoption, single instance, quit confirm, per-profile operation locks, bounded queues. All 20 runtime review findings fixed (6c96880).
- **Desktop:**
  - UI v2: true black, own title bar, projects, settings dialog, palette, English only;
  - sessions UI: xterm terminal, add-account dialog, cards, Inbox;
  - helper bundling: the verified ConPTY files next to the exe, the relay in `<MONOLITH_HOME>\bin`; NSIS installs to `%LOCALAPPDATA%\Programs\Monolith`.
- **Structured transport (ADR 0008, 301ffdc):** `claude -p` stream-json chats in a pipe child inside the job; stdio control protocol as the permission host (`--permission-prompt-tool stdio`; `monolith-relay mcp` is the fallback); Monolith trust gate per folder; transparent resume; sign-in in browser mode (`claude auth login`, output discarded) with the console as fallback; fake-claude speaks stream-json. Real-CLI checks: [design/chat-structured.md](design/chat-structured.md) §7.
- **ADRs:** 0006 (paste advisory), 0007 (OFL fonts), 0008 (structured transport by default; user decision).

- **Chat UI (a2e136a):** no terminal; windowed message list with streaming markdown (lowlight highlighting), thinking, tool rows and groups, subagent blocks, todos, inline cards, side panel (Changes, Todos, Usage), composer with images, `/` commands, model/mode/effort chips, Stop/Esc interrupt; trust dialog; browser sign-in with a console fallback. Verified live with fake-claude; deviations in [design/chat-structured.md](design/chat-structured.md).

The user's app runs from the worktree `E:\workspace\monolith-stable` (branch `stable`, prebuilt; launch: `scripts\clean-env.ps1 -- pnpm dev` there). It is fast-forwarded to `main` only at wave boundaries, after telling the user, so merges into `main` never restart the user's window.

Discovery reports: `docs/research/discovery-2026-11-22/`. The roadmap was verified (60 of 61 bug findings kept; E9 refuted), critiqued and revised, and committed at 74a9c38.

Paused: waits for the redesign (user decision of 2026-11-24; nothing here is started before the user says so):
- **W3-09 (V2):** the next real-CLI run. V1's raw captures may be deleted now; the lead does that.
- **P-01** (Win32 guardrail in `check.ps1`) and **P-02** (typed refusals instead of silent fallbacks), portability.md §11. **P-03** (extra Rust targets in `rustup`) is a global toolchain change and also waits for the user's yes.
- **W4-02 (the rest of it), W5-01, W5-02, W5-03, W5-06, W5-07, wave 6.**
- **W5-04b (3D and CAD, part two; ide-program.md §3.1):** COLLADA, USD, `.3dm`, IFC, DXF, the scene tree, animation, a normals view and a screenshot, plus the FreeCAD and `tauri dev` checks.
- **W4-10b (language servers, part two; ide-program.md §3.1):** declaration and type definition, scrollbar marks, outline, Ctrl+T, inlay hints, references across closed files, and a check of the running app.
- **W4-03b (agent-aware editing, part two; ide-program.md §3.1):** attribution "outside Monolith" and "chat X (command)", "Open proposed edit" and the dirty-file card warning, Follow the agent, no chips for Read-denied files, and shell-made changes in the queue.
- **W4-04b (Git, part two; ide-program.md §3.1):** per-turn snapshots (shadow repo), the Changes panel sources, editor gutter markers, git letters in the file tree, hunk staging, discard, blame, conflict merge, and branch rename and delete.

Still open from wave 2:
- At the end of wave 2: tell the user, fast-forward `stable`, and the user checks a normal chat day (roadmap §8).

Waiting for the user:
- **Typed text in older WebView2 files:** before dbdcd57, WebView2's autofill stored text typed in plain fields (it may include tokens) in `webview\EBWebView\Default\Web Data` of each data root. Nothing was deleted; say whether to clear it.
- **A crash-report upload:** the W4-07 crash check made one attempted upload to Microsoft, recorded by Crashpad (see the report); whether it arrived is not known. Uploads are off now for the main window.
- **WebView2 component downloads:** they stay on as the lead's default. S8 suggests the opposite and names C12; the user has not answered.
- **`E:\workspace\run.ps1`:** a 0-byte file outside the repository that the W4-08a agent wrote by mistake and was blocked from removing.

Open follow-ups:
- **Bridge:**
  - The mod template reads `MONOLITH_BRIDGE_PORT` from env; pin it via the generated `--settings` env if S2 confirms precedence.
  - Brief A.1/A.5 relay command lines need `--port`.
  - Hyper-level rejections are not counted.
- **Chat:** an interrupted turn's partial text is lost after a reload (no final `agentText` for interrupted blocks); `session_send` returns no message id; images only as attachments.
- **Structured:** managed-policy detection (`denyInsteadOfPrompting`, SDK-56); session mods on a `-p` resume in the trust list (SDK-30); billing label for usage-credit models (CLN-23); idle ceiling 15 min and card expiry 60 min to confirm; chats stay registered for the app run; stored PTY sessions cannot continue as chats.
- **Runtime:**
  - archive pass (§5.6);
  - managed-policy detection and degrade; integrations-off switch; merged `allowedHttpHookUrls` check; OTEL off until the policy check;
  - `list_sessions` / `fork_into` (S4);
  - login-expiry warnings; "Delete profile data"; tray (§6.6);
  - the verify-with-real-CLI lists in [design/session-runtime.md](design/session-runtime.md) and the structured task report.
- **Adapter:**
  - `InstallCandidate` status field; `CommandSpec.env` doc;
  - read-only "decided elsewhere" interaction state;
  - `--disallowedTools` command-line length (SET-25).
- **Accounts (W3-04):**
  - "Continue in a terminal…" should use the absolute path of the CLI Monolith runs, not `claude` from PATH (lead decision; small, goes in the next accounts touch).
  - The `subscriptionType` mapping (personal vs organization) is a guess until V2.
- **UI:**
  - project row account avatar and its "Default account" menu (not built in W3-04); `delete_profile` to `StoreError::InUse`;
  - black first frame for Light-theme users;
  - resize from the top/left edges and corners, multi-monitor DPI, high contrast;
  - a release build and an NSIS compile (NSIS not installed here).
- **Extension library (W4-06), for V2 (W3-09):** the CLI's JSON shapes, above all `shownCommand` and the `sensitive` flag in `configure --json` (a wrong name would show a secret field unmasked). Until then lists stay click-only (`LISTS_OFFLINE_VERIFIED = false`). The report lists all eleven points.
- **Viewer frames (W4-01), for the user:** wry injects Tauri's frame bridge into cross-origin frames on WebView2 158. Reporting that to Tauri privately is the user's call; nothing is sent.
- **Viewer frames (W4-01), for W4-08a:** add `monolith-fs.localhost` and `monolith-view.localhost` to the browser navigation block list (T19).
- **Docs (SEC-01):** brief §9.2 still says to use `devCsp` for the dev server; it is now the shipped `csp`, sent by Vite.
- **Worktrees (SEC-01):** the worktree dialog (`worktrees.rs`) still works in a project whose folder is refused. Decide with the next worktree touch.
- **Frame probe (SEC-01):** `hostile-pdf-runs-no-code` fails in the dev app on its `hostile.listening` control, with the page CSP on and off. The report saw no marker, message, dialog or outbound request, but without the control that run's empty violations list proves nothing.
- **Cards (W2-02F):** real Bash cards suggest adding the chat's own folder. Drop that option when the folder is the chat's own cwd or inside it. Small, with the next cards touch.
- **W2-02F, for V2:** that `apiKeySource` is refused in time on the real CLI, and the scale of `unifiedWindows.utilization` (the fixture is scrubbed, so the code assumes that at most 2 is a fraction).
- **Previews (W5-05), after the redesign:** 7z, JPEG XL, HEIC, RAW and RAR.
- **Threat model (W5-05):** ADR 0003 rows for the new parsers (office files and archives read in the core, and LibreOffice on a click) are still to be written.
- **After V1 (W2-02):**
  - The user: trust carry-over (S3). Trust the main checkout once in the TUI, then open an in-repository and an outside worktree and see whether the dialog comes back. Only then flip `LOCATION`.
  - V2 (W3-09): the leftovers in the report's "Left for V2", including a deny with `interrupt: true`, an interrupt while text streams, `permission_denied`, a running Workflow, image and PDF size limits, and a refused start in a signed-out profile.
- **MCP toggle (W3-02b, after V2/W3-09):** if `mcp_toggle` writes `.claude.json`, set `MCP_TOGGLE_LIVE = false` in both Rust (`structured/choices.rs`) and the UI (`lib/extensions/model.ts`). The switch then becomes next-start only.
- **Review queue (W4-03), for V2:** check `@path#a-b` with the real CLI (no real `claude` ran, so the range form is unverified), and the Recycle Bin move in the live app (tested only up to the shell call).
- **Previews (W3-06b), for V2:** record the `file_suggestions` reply shape.
- **Activity counts (W3-01b), for W6-02:** point the sidebar's "Background" item (and the palette's `is:background`) at the W3-01b counts. The attach-at-load item is closed by W3-11.
- **Elicitation route (W3-07, after V2 Q17):** set `STRUCTURED_ELICITATION_HOOK = false` and accept ADR 0016. V2 also confirms the `list_permission_rules` shape and what `elicitation_complete` does to an open request.
- **Layout (W3-13 phase B):** the user checks by hand, on the next stable build, that the window drags by the free gap in the title-bar tab strip and not by a tab. CDP cannot drive the native drag region.
- **Language servers (W4-12, W4-10):** W4-10 ran one live download, rust-analyzer (release 2026-11-23, run on 2026-11-24, hashes matched; `spikes.md`). The other servers' archive layouts are unverified, and each check is a download that needs the user's consent; for the rust-analyzer one, the lead reports: told the user before it ran, no explicit yes.
- **Language servers in the editor (W4-10), as its agent reported:** `Channel` framing is tested in Node only; references and implementation have no test; not viewed on screen after the last main merge: the status-bar item, the settings panel, the project-local warning, the light theme, code actions, formatting and signature help with a real server, and the idle stop. W4-10b covers these.
- **Terminal (W3-15, lead decision):** the "Quit Monolith?" dialog should also list running terminal shells and ask before closing them, as it does for chats. Small; goes with the next quit or terminal touch.
- **Workspace (ADR 0012):** since W3-14, writes refuse a project folder that was later replaced by a link to a share, but reads still follow such a link. Close the read side in a later workspace touch.
- **Notifications (W3-11):** the user checks one physical click on a Windows notification by hand on the next stable build.
- **Packaging (W6-05):** the release installer registers the app's AppUserModelID, so notifications carry Monolith's name. Debug builds write nothing to the registry, so dev notifications show "Windows PowerShell".
- **Store:**
  - profile remove vs delete-data semantics (§5.4); `top_level_only` session filter;
  - `RateWindow::Other(String)`; `PRAGMA secure_delete` for org retention.
Previously:

Phase 0 (bootstrap and spikes). B0-B2 done; S1 automated parts done; S2 harness built (selftest 68/68), real runs wait for U1; waiting for user checkpoint U1. Brief sections for the next session: §0, §3, §10.1-§10.2, Appendix A, Appendix B, plus [verification-2026-11-22.md](research/verification-2026-11-22.md) and [amendments.md](research/verification-2026-11-22/amendments.md), which correct the brief where they differ.

## Done

- B0: repository bootstrap (git `main`, ignore/attributes/editorconfig, MIT + Apache-2.0, README with the non-affiliation notice, brief in `docs/brief.md`, `CLAUDE.md`, this file, ADR 0001). Dev scripts `scripts/clean-env.ps1`, `scripts/login-profile.ps1`, `scripts/scan-sensitive.ps1`, `.githooks/pre-commit`, all reviewed in two independent rounds (54 verified findings fixed).
- B1: environment check, see `docs/research/environment-2026-11-22.md`.
- B2: verification, see `docs/research/verification-2026-11-22.md`: 1389 claims (553 confirmed, 760 deltas, 213 of them high impact), 3088/3088 cached-source quotes verified, 348 proposed brief amendments. The CLI help of 2.1.330 is compared in `verification-2026-11-22/cli-help.md`.
- S1 (automated parts): `spikes/pty-probe` and `spikes/pty-window`, see `docs/research/s1-conpty-2026-11-22.md` and ADR 0002 (own Win32 ConPTY code with the bundled OpenConsole). Real claude 2.1.330 renders cleanly; a 100 MB flood keeps the window at rAF p95 6.2 ms; Job Objects leave no orphans; only the bundled ConPTY passes the OSC 7501 reply.
- Threat model: draft ADR 0003 (proposed). Transport: draft ADR 0004 (proposed).
- S2 harness `spikes/bridge-probe` (plugin + settings generator, loopback hook/OTLP server with the §9.3 checks, relay, observe-only mod template): `selftest` 68/68, no claude started.
- `crates/scrub-fixtures` (dev-only fixture sanitizer), `scripts/dev-doctor.ps1` (B1/U1 check), `spikes/s3-s4` run scripts.
- Third independent review (ConPTY host, scrubber, new scripts): 23 verified findings fixed; ADR 0002 lists the resulting monolith-pty requirements.
- Lead decisions so far: version gate raised to 2.1.330 in the dev scripts (B2 CLN-14); the bridge mod will not hook gating events (`tool.call`, `prompt.submit`, `agent.spawn`) or `http.fetch` (B2 CLM-13, MOD-63); the dev settings guard covers the extra provider variables and refuses dialog-answering keys.

## In progress

- See Current. The Phase 0 items below (In progress, Next, Blockers) are kept as history; U1's installs are done, and the dev profiles `spike-a` and `spike-b` were signed in on 2026-11-24 (both claude.ai).

## Next

1. U1 (user): update Claude Code to 2.1.330 and keep one install; install pnpm, gitleaks, cargo-deny; sign in dev profiles `spike-a` and `spike-b` with `scripts\login-profile.ps1`; answer the open questions below. `scripts\dev-doctor.ps1` shows what is still missing.
2. After U1: re-run `--help` on the user's install; S2 real runs (`spikes/bridge-probe/README.md`, about 10 short haiku requests); S3 and S4 (`spikes/s3-s4`, about 7 turns); scrub the S2 captures into `fixtures/claude/2.1.330/`.
3. U2 hands-on checklist (S1 input items, S2 TUI approvals, S9 background hosting), then the bridge and profiles ADRs and the Phase 0 exit report (U3).

## Blockers

- None. U1's installs are done, and `spike-a` and `spike-b` were signed in on 2026-11-24.

## Open questions for the user

1. Legal position (B2 policy): Consumer Terms §3 non-compete and "automated or non-human means" clauses; the legal page's "may not remove, disable, or restrict any authentication method" and "may not ... intermediate Claude usage" conditions for running Claude Code in a product. Recommendation: ask Anthropic before publication, record the answer in an ADR.
2. Hard constraint §3.4 wording: allow the terminal layer's automatic replies to terminal queries (needed for OSC 7501 and normal terminal behaviour; ADR 0003 T7).

## User decisions

| Date | Decision |
|---|---|
| 2026-11-22 | Brief approved as spec and plan; multi-agent orchestration opted in for the whole project (§0.2). |
| 2026-11-22 | Implementation decisions delegated to the lead; the user reviews afterwards. Parallel workflows are fine. |
| 2026-11-22 | The lead does everything except sign-ins; global installs, `claude update`, PATH changes allowed (bypass permissions). Done: Claude Code 2.1.330 (native, the npm install removed), pnpm 12.21.0, gitleaks 8.30.1, cargo-deny 0.22.0. |
| 2026-11-22 | Order changed: build the app first; the user signs in inside the app (add-profile flow, brief 5.2) instead of `scripts/login-profile.ps1`; the real-CLI spikes S2-S4 and S9 run once a profile is signed in through the app. Until then everything is tested with `fake-claude`. |
| 2026-11-22 | Default UI language follows the OS locale (English and Russian shipped); the §3.4 carve-out for automatic terminal-query replies is accepted (ADR 0003 T7); personal use continues and Anthropic is asked before any publication (legal questions in B2). All delegated to the lead ("делай как знаешь"). |
| 2026-11-22 | UI v2: true black theme in the style of Kimi and the user's launcher, custom title bar, shadcn-svelte, projects in the sidebar, UX simplification ([design/ui-v2.md](design/ui-v2.md)). The UI is English only; the i18n plumbing stays for later languages (supersedes the OS-locale decision). |
| 2026-11-22 | No terminal in the UI: chats run on the structured transport (`claude -p` stream-json) like the official Desktop Code tab; the user accepts the billing and policy risks (brief §4.1, headless.md) and will handle problems as they come. ADR 0008 supersedes ADR 0004's PTY default; spec [design/chat-structured.md](design/chat-structured.md). |
| 2026-11-22 | After the first real use the user asked for: bypass mode and always-allow, clearer project → chat hierarchy, Fable and the real model list, effort, ultracode, a working indicator that survives approvals, live thinking tokens; then (1) bug investigation, (2) Claude Code feature parity research, (3) visibility of running commands/agents/workflows, (4) chat previews and a full agent-focused IDE for most file types incl. 3D, (5) per-chat account choice in the composer, (6) a built-in browser for agents with cookie import and optional persistence, (7) visibility and a library of skills and MCP servers. The lead manages the agents and decides. |
| 2026-11-24 | Bypass permissions in any folder, not only in Monolith worktree chats. It keeps:
  - the per-chat opt-in dialog;
  - never a default;
  - managed policy respected.

  Worktrees stay a separate feature, recommended in the dialog. This supersedes D2 and amends hard constraint 7 (brief §3, CLAUDE.md, ADR 0011). |
| 2026-11-24 | IDE editor: CodeMirror 6 (L8 stands). |
| 2026-11-24 | Language servers: Monolith downloads and hosts them itself, on a click or after a one-time prompt per language. Downloads come only from official sources, with checksum verification and no automatic update checks. New WP W4-12. |
| 2026-11-24 | Terminal panel: a shell panel on Ctrl+`, hidden at start and never used for Claude chats. This does not revert "no terminal chat view". |
| 2026-11-24 | Layout: tabs. The agent chat is the default pinned tab; files, previews, diffs, git and the browser open as tabs beside it, like VS Code. Owned by W3-13; the user reviews a design note and mocks first. |
| 2026-11-24 | Layout (after reviewing W3-13 phase A): no chat header row. |
| 2026-11-24 | Layout: no splits for now, tabs only. |
| 2026-11-24 | Layout: paths Claude writes open as tabs. |
| 2026-11-24 | Layout: Files and Git belong to the project, in a redesigned right panel, not in a global sidebar switch. |
| 2026-11-24 | Layout: Git must handle several repos per project. |
| 2026-11-24 | Layout (approved from the W3-13 A2 mocks): one chat tab per project, following the sidebar; files open beside it, and the tab set changes with the project. |
| 2026-11-24 | Layout (A2): the right panel has two stacked sections, chat (Activity, Changes, Todos, Usage) above project (Files, Git, Search). |
| 2026-11-24 | Layout (A2): Git lists every repo in the project with its branch and changes, and each repo opens its full git view as its own tab. |
| 2026-11-24 | Layout (A2): compact title-bar tabs (28 px, 12 px text). |
| 2026-11-24 | Git tab: each repo's full Git view shows the history as a commit graph, GitKraken-style in function but in our own design, with no copied look or branding. It has branch lanes; a commit list with author, date and message; refs and tags; commit details with a diff; and branches and worktrees. Read-mostly, with no fetch, pull or push (C12). In W4-04's scope (ide-program.md). |
| 2026-11-24 | HTML files open in the built-in browser pane (WebView2, Edge's Chromium engine, in its own isolated environment), with scripts. W4-01's scripts-off static preview stays as a safe quick preview. Input for W4-08b; S8 evaluates the local-file mapping. |
| 2026-11-24 | The app will be ported to macOS and other platforms. From now on, OS-specific code must stay behind small platform modules with a platform-neutral API. An audit package is being dispatched (`docs/design/portability.md`). |

## Real-CLI usage (Phase 0 ceiling: about 40 short model turns)

Model turns used: 0 in Phase 0; V1 (W2-02, 2026-11-24): 18 Haiku and 2 Opus 5.5. Non-model invocations (`--version`, `--help`, `auth status`, TUI renders under the never-signed-in `sandbox` profile) are logged in `docs/research/spikes.md`.
