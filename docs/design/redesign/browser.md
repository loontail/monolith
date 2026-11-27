# Redesign spec: the browser

Area: the browser pane's face, identities by Git profile, beside the chat, find in page, zoom, local servers, first search, Settings › Browser, the link dialog.
Screens: `web0 webq web webs webi webp webm weba webd webx weby webl webn webe webu sweb tabs`.
Written 2026-11-24 against `main` at b6edab5 (the code of 831afb9 plus the rename). Aligned with `design-system.md`, `shell.md`, `git-profiles.md`, `git.md` and `agents-inbox.md` of this folder (§7); primitives are named as in `design-system.md` 2.10. Reference: the UI reference folder outside the repo (`screens/`, `html/`, `mock.css`, `tokens.json`, `icons.json`, `prototype.html`). Where this file and a picture disagree on purpose, it says **Deviation**.

Token names are those of `tokens.json` (`ground`, `side`, `card`, `selected`, `line`, `lineStrong`, `text`, `textNav`, `textMuted`, `textFaint`, `hover`, `primary`, `onPrimary`, `attentionText`, `attentionFill`, `okText`, `errorText`). Sizes are CSS px. Text is Geist 13.5 unless said. "Engine" is the WebView2 controller in its own child HWND; "slot" is the DOM box it is placed over.

Decisions taken here, in one place:

| # | Decision | Why |
|---|---|---|
| B1 | Popovers and menus over a live page are shown through a hole in the engine's window (`SetWindowRgn`), dialogs and the settings window over a still picture. The picture stays the fallback for everything if the spike row of §2.0 fails. | The zoom row of the More menu must change the page while the menu is open; a menu must not appear 70 ms late over a page that stops |
| B2 | An identity is a browser profile or Private (0.1). Wire `{kind:"profile",id}` / `{kind:"private"}`, folders `profile-<id>` / `private`. | User, 2026-11-25 (replaces `bid: gitp`) |
| B3 | Void (plan R10, R20). Was: kept sign-ins of the old AI-account identities are never mixed into a Git profile silently: one temporary card in Settings moves or deletes them; what was not kept is deleted at the first start. | No mapping exists between an AI account and a Git profile |
| B4 | Search engine is an enum (`ask`, `duckduckgo`, `google`, `bing`); a custom address goes. | Only these are drawn; no URL crosses IPC |
| B5 | Favicons, Do Not Track, "Web links of a chat", the SmartScreen and cookie questions, "Delete identity", the new-tab text go. | Not drawn |
| B6 | Zoom is per site and profile, find is WebView2's own (`ICoreWebView2Find`), both without script in the page. | Works on every page, nothing is injected |
| B7 | Local servers are listed from the TCP listener table joined with Monolith's own jobs, then with command lines of same-user processes that name a project folder. Nothing is ever contacted before the click. | A probe could consume a one-shot sign-in callback |
| B8 | In the split a click on a chat in the side bar changes the chat beside the page and stays in the split. **Deviation** from the mock, which leaves it. | The split is for working with both |
| B9 | A page gets a right-click menu (the engine's own, filtered). Not drawn. | Today a right click does nothing, so nothing can be copied with the mouse |

### 0.1 Browser profiles (user, 2026-11-25; plan R27)

This section wins over every other line of this file and of the other specs that speaks of identities by Git profile (2.4, 2.11, 3, 5, 6.2, 7, 8; `git-profiles.md` P9, 6.15; `git.md` 6.13).

**What it is.** A browser profile is a name, a colour and one browser data folder: its own cookies, storage, site answers and zoom. It knows nothing of Git profiles and AI accounts, and they know nothing of it. Private stays what it is: not a profile, keeps nothing.

**Data.** `BrowserProfileId` in `monolith-core/src/ids.rs` (the same `is_valid()` rule), table `browser_profiles (id, label, color, position, keep_data, created_at)` in `monolith-store`; `Identity::Profile(BrowserProfileId)` replaces `Identity::Git`, folder `profile-<id>`, runtime profile name `profile`. The choice per project is a settings row `browser.projectProfile.<projectId>`, cleared with the project and with the profile. An empty list gets one profile "Default" at start; the last one cannot be removed. Database in memory mode: the list is "not known", folders are left alone, only Private opens. Nothing of `git-<id>` folders is read or moved (R20).

**Core.** `BrowserState` owns the list (the trait `BrowserProfiles` stays as the seam for tests, implemented by the profile store). Commands, each in the ACL list and each made by the user's click where it changes something: create (label 1-40 characters, trimmed, unique without case; colour of `RING_COLORS`), update, reorder, remove (its pages close, its browser ends, the folder, site answers, zoom and project choices go, through `retire` and the folder rules that exist), project choice get and set. `browser_status` carries the profiles in order with label, colour and `keepData`; an event tells every window of a change. The error code of a profile that is gone is `profileGone`.

**Which profile a new tab has,** first that fits: the one asked for (a popup keeps its opener's); the project's choice; the one used last in this run; the first of the list; Private. No host rule. `browser.open(url, { project })` is what other areas call (pull requests: the repository's project); they never name a profile.

**Mark.** `BrowserProfileMark { label, color, size }`: a filled circle in the profile's colour with its first letter, 700, with the same contrast rule as `AccountAvatar`. So the three kinds differ by shape: AI account a filled rounded square, Git profile a ring with two letters, browser profile a filled circle. Sizes 18, 20, 24.

**Identity menu** (2.4 in all measures): the browser profiles with the mark, a line, Private, a line, "Manage profiles" (`gear`, opens the settings section). The chip always has its menu, because there is always a profile.

**Settings › Browser profiles** (own section `browserProfiles` after Git profiles, with an icon of the set that no other section uses): one row per profile: drag handle on hover, mark 24, name, "Stay signed in" switch (off by default, the tooltip of 2.11), `ellipsis` with Edit, "Clear data…", "Remove…"; the first row has the muted word "Default" unless it is its name. Edit opens the row in place: name field, the colours, Cancel, Save. Foot: "Add profile". Dialogs: "Clear {name}'s data?" as in 2.11; "Remove {name}?" / "Its pages close. Sign-ins, storage and site answers are deleted." / Cancel, Remove (danger). Settings › Browser keeps Search, Allowed to sites, Sends data to Microsoft. Until BR-4 the same list component stands in today's Settings › Browser in place of "Stay signed in".

**Settings › Projects** (GP-4): row "Browser profile", a select with "Last used" and the profiles.

**BP-1 Browser profiles (M).** All of the above but the final menu face (BR-3), the settings section (BR-4) and the project row (GP-4); in today's look, with mocks, `ref` and gallery entries of the mark, docs (ADR 0023 amended, `docs/design/browser.md`, brief 9.6) and tests. Accept: two profiles keep separate cookies (live); a profile made, renamed, reordered and removed in one window shows so in another; removing one closes its pages and deletes its folder, also after a crash in between; the last one cannot go; a project's choice decides a new tab and goes with the profile; nothing in the tree connects the browser with Git profiles (grep); gate green.

### 0.2 What is true after the quality round (2026-11-27)

These lines win over the rest of this file where they differ (`docs/reports/qa-browser.md`, `br-3.md`, `br-4.md`).

- **Void** (plan R10, R20): B3, 2.11 item 5 ("From an AI account"), 6.2 "Migration of old data", `browser_legacy_move`, `browser_legacy_delete`, `BrowserStatus.legacy` and the search-template migration. None of them exists; an unknown stored value is its default.
- **Settings** (2.11): "Stay signed in" is the card of Settings › Browser profiles (0.1). Before the status a row shows its spinner, then "… could not be read" with Try again (`RowState`); lists show Settings' three skeleton bars, not a muted "Loading".
- **Tabs** (2.6, 2.13): the amber dot stands in the chat's 12 px mark column, as drawn, not in the 15 px icon column.
- **Bar** (2.1): the identity chip is the design system's strip button (padding 8). The address field's edge is in `text` while its input has the focus (CSS, not a state). The zoom value of More is named "125%, Reset zoom". The Find field (2.7) shows its focus as a line under its text (`Input bare="line"`). An address too long for the field (2.2): the rest after the host, or a file's folder, gives way first with its ellipsis; the host (with `http://`) or the file's name keeps its width until it alone is too long, then ends in one. In the address list a server's port stays whole while its project gives way.
- **Names** (2.3, 2.6): a Forget of the site popover is named as in Settings › Browser ("Forget: Camera, localhost:5173"), a download's Cancel, Show in folder and close by its file ("Close: trace.zip"); their tooltips keep the one word.
- **Failures** that no row or strip says (an answer, Show in folder, a Cancel of a download that still runs, a profile change whose row is gone, Copy address) are the corner's error notices; developer tools that do not open are the page's note strip, as Back and Reload are. A folder still held by the browser that just stopped (`0x800700AA`) is `browserFolderInUse`, with Try again.
- **Sites** (2.3, 2.6): a dialog or a download names its site with the port where it is not the scheme's own ("localhost:8765 says"), as the feature questions do. A refused request's host comes without its port, so the site popover names it only when its hostname is not the page's.
- **Icons** follow `design-system.md` 2.9: `arrow-down-to-line` for downloads, `laptop-minimal` for this computer and the servers.

---

## 1. Current state

### 1.1 Frontend (`apps/desktop/src/lib/`)

| File | LOC | Responsibility |
|---|---|---|
| `browser/model.ts` | 310 | Pure functions: `siteOf`, `addressParts`, blocked list, label maps (`REFUSED_LABEL`, `REASON_LABEL`, `LOAD_ERROR`, `FEATURE_LABEL`, `errorKey`), `chordEvent`, `paneKey`, `paneRect`, `isCovered`, `SEARCH_ENGINES` |
| `browser/port.ts` | 145 | `BrowserPort`: 21 calls + `listen`; `ipcBrowser`, `notConnectedBrowser`, `useBrowserPort` (mocks, tests) |
| `browser/store.svelte.ts` | 627 | `Page` (one per tab), `BrowserStore`: open, navigate, identity, local web, prompts, downloads, suspend after 60 s, first-use and keep questions |
| `browser/pane.svelte.ts` | 204 | `PaneController`: places the engine over the slot, freeze-frame under overlays, cuts for notices and the floating panel |
| `components/browser/BrowserTab.svelte` | 17 | Lazy shell (its own chunk) |
| `components/browser/BrowserTabView.svelte` | 81 | Bar + strips + slot; pane keys |
| `components/browser/BrowserBar.svelte` | 270 | 32 px bar: nav, address, blocked popover, web chip, identity, menu |
| `components/browser/BrowserStrips.svelte` | 296 | Questions, notes, keep question, downloads |
| `components/browser/PageState.svelte` | 125 | New tab text, first-use card, errors |
| `components/browser/IdentityChip.svelte` | 104 | Identity menu by AI account |
| `components/browser/LocalWebChip.svelte` | 80 | "Offline" / "Web: n" popover |
| `components/browser/BrowserSettings.svelte` + `BrowserSection.svelte` | 328 + 8 | Settings › Browser (lazy) |
| `components/LinkDialog.svelte`, `stores/links.svelte.ts`, `links.ts` | 121, 85, 50 | Confirm before any external link |
| `i18n/en/browser.ts` | 225 | 189 keys, prefix `browser.` |
| `dev/mocks/browser.ts` | 446 | Mock engine (a box over the app), flags `browser*` |

Entry points outside: `components/layout/TabStrip.svelte:90-262` (icon, title, account dot, asks dot), `layout/tabs.ts:234-250` (`storable`: web pages are never stored), `components/AppShell.svelte:99,142,179` (reclaim, Ctrl+Shift+B), `components/CommandPalette.svelte:116-123`, `components/workspace/FileTree.svelte:229-233,787-791`, `components/chat/PathMenu.svelte:28-62`, `components/workspace/PreviewTabView.svelte:98-130`, `components/Notices.svelte` (`data-notices`), `keys.ts`, `terminal/keys.ts`, `stores/index.ts:90-123`, `stores/ui.svelte.ts` (`SETTINGS_SECTIONS`, `CENTER_TAB_KINDS`), `components/settings/sections.ts:65-69`, `vite.config.js:47-53` (warm-up), `scripts/ui-snapshot.mjs:2837-2902` (16 scenarios).

Callers of the link dialog (`links.request`): `BrowserBar.svelte:257`, `cards/InteractionCard.svelte:267`, `extensions/ServerRow.svelte:180`, `extensions/library/mcp/{AddDialog:110,RegistryBrowser:272,283}`, `ExternalLink.svelte:13`, `markdown/Inlines.svelte`, `Terminal.svelte:34`, `terminal/ShellView.svelte:49`, `workspace/viewers/{DocBlocks:46,PdfViewer:120}`, `workspace/lsp/clients.svelte.ts:387`, `stores/index.ts:94`.

### 1.2 Engine crate (`crates/monolith-browser/src/`)

| File | LOC | Responsibility |
|---|---|---|
| `engine.rs` | 606 | `BrowserEngine` trait, `EngineCapabilities`, `EngineError` codes, `TabInfo`, `EngineEvent`, `EngineChoices`, `PixelRect::from_css` |
| `identity.rs` | 218 | `Identity`, folder names, `IdentityPrefs` |
| `data.rs` | 446 | Folder prepare, wipe (keeps 12 component folders), sweep, crash-report bounds |
| `policy.rs` | 854 | `UrlPolicy`, vendor and app hosts, `parse_address`, `parse_input`, `check_search` |
| `guard.rs` | 193 | Request filter patterns, resolver rules |
| `prompts.rs`, `sites.rs` | 270, 211 | Questions and answers, downloads' names; per-identity site rules (`sites.json`) |
| `local.rs` | 457 | Local pages: host, CSP, reports, "load from the web" |
| `approvals.rs` | 565 | Agent approvals (data model only, W5-02) |
| `grant.rs` | 52 | `BrowserClick`, `EnvironmentCleared` |
| `unsupported.rs` | 135 | Other platforms refuse |
| `windows/{mod,tab,ask,com,process,args,claims}.rs` | 1163, 741, 515, 213, 264, 88, 71 | WebView2: environments, tabs, handlers, questions, HWNDs, jobs |
| `windows/live.rs` | 2032 | Live tests against the installed runtime |

### 1.3 Desktop host (`apps/desktop/src-tauri/src/browser/`)

`mod.rs` 665 (state, start guard, retention, identities, 8 commands), `choices.rs` 261 (settings, prefs, sites, clear), `pane.rs` 167 (answers, capture, suspend, devtools, downloads, local web), `events.rs` 229 (50 ms joined queue, event `browser-changed`), `files.rs` 269 (local pages through the workspace guard), `tests.rs` 826.

**IPC today (21 commands, all in `ipc.rs:393-414` and `ipc/acl_commands.rs:231-252`):** `browser_status`, `browser_open`, `browser_open_file`, `browser_close`, `browser_navigate`, `browser_history`, `browser_place`, `browser_focus`, `browser_answer`*, `browser_capture`, `browser_suspend`, `browser_dev_tools`, `browser_download_cancel`, `browser_download_show`, `browser_local_web`*, `browser_set_settings`*, `browser_set_prefs`*, `browser_sites`, `browser_site_forget`*, `browser_clear_data`*, `browser_delete_identity`*. (`*` makes a `BrowserClick`; `clicks_are_made_by_their_own_commands` pins the list.) Event `browser-changed {events, dropped}`.

**Storage:** settings rows `browser.settings` (JSON) and `browser.identity.<folder>` (`{keepData, keepAsked}`); files `<MONOLITH_HOME>\browser\<folder>\EBWebView\…` and `<folder>\sites.json`; sessionStorage `monolith.browser.opened`. Folders: `acct-<profile id>`, `clean`, `local`, `local-web-1..12`.

**Wiring:** `lib.rs:146-149,182,205-222`.

### 1.4 Tests that pin behaviour

- TS: `browser/model.test.ts` (addresses, blocked, words for every code, chords, pane keys, placing, search), `browser/store.test.ts` (nothing before a click, identities, SmartScreen question, storage, reopen, popups, ended pages, C5, local pages, questions, keep question, downloads, suspend, no engine names), `layout/tabs.test.ts:155-175`, `keys.test.ts:59-61`, `settings/sections.test.ts:16`, `layout/registries.test.ts:17`, `i18n/areas.test.ts`.
- Rust unit: `identity`, `data`, `policy`, `guard`, `approvals`, `sites`, `prompts`, `local`, `args`, `com`, `process`, `engine`.
- Rust live (`windows/live.rs`): `no_page_reaches_the_app`, `hostile_pages_are_refused`, `identities_are_apart_and_wiped_at_exit`, `crash_dumps_stay_local_in_every_environment`, `the_browser_ends_with_a_crashed_app`, `a_start_with_a_debugging_switch_is_refused`, `a_local_page_is_offline`, `tabs_navigate_hide_and_stop`, `pages_ask_and_the_user_answers`, `downloads_wait_for_the_user`, `a_local_page_with_web_access_reaches_only_the_named_hosts`, `web_access_resolves_one_host_and_port`, `links_leave_a_local_page_only_by_the_user`, `choices_and_suspended_tabs`.
- Desktop (`browser/tests.rs`): guard refusals, retention, choosable identities, app ports, managed keys, vendor list in two crates, app hosts blocked, **kept chords cover `keys.ts`**, error codes, settings reach the engine, answers live in the folder, local web, every environment through the guard, crash switch, click list, logs without addresses. `ipc/acl.rs` (command list = ACL list, in order).

---

## 2. Target

### 2.0 The engine window and what is drawn over it

**Technique today** (`pane.svelte.ts`): the engine's HWND is a child of the main window above the main webview, so it covers everything the DOM draws in the slot. While an element matching a selector list touches the slot, a PNG from `CapturePreview` goes into an `<img>` in the slot and the HWND is hidden; on close the HWND returns and the picture stays under it 700 ms. Tooltips open upwards. Notices and the floating panel take rows or a column of the slot. Faults: §9 rows 1-6.

**Technique now.** One registry of everything that floats, and three ways to make room:

Base of every popover and menu: `card`, border 1 `lineStrong`, radius 12, padding 6, shadow `0 18px 50px rgb(0 0 0/45%)` (not over a live page, rule 3).

| Kind (registered by the design-system primitive) | Over a live page | Reason |
|---|---|---|
| `menu`, `popover`, `notice` | **hole**: the engine's window gets a region without the element's rectangle | page stays live and interactive, no delay |
| `dialog`, `sheet` (anything with a dimmed backdrop: link dialog, settings window, search palette, confirm dialogs) | **picture** (freeze) | the page must be dimmed under the backdrop |
| `tooltip` | nothing; tooltips of the bar keep `side="top"`, tooltips inside a hole are part of it | 46 px bar leaves no room below |

Why a hole works: DirectComposition content, which is what the engine presents, is "clipped to the window's visible region" on all four layers of an HWND (Microsoft, `IDCompositionDevice::CreateTargetForHwnd`, Remarks), and `SetWindowRgn` sets that region for the host window and so for the engine's child windows in it; the sibling below (the main webview) is then visible and gets the mouse there. This is not measured yet, so **BR-2 starts with a spike row** in `spikes/browser-pane` (row 5.14, next to 5.9-5.10, which already sample screen pixels): live green pane, hole of 330×185 at 150 % DPI; expect the UI's colour inside, green outside, `WindowFromPoint` inside not a descendant of the pane, animation still at full rAF, no flash over 20 open/close cycles, and after a resize. Pass: `EngineCapabilities.cutouts = true`. Fail: `false`, and menus and popovers use the picture too (the zoom row then takes a new one 150 ms after each step), while a notice, which may stay for minutes, takes its rows off the slot as notices do today (`data-notices` stays for that). Nothing else in this spec changes.

Considered and rejected: the engine below a transparent main webview (windowed WebView2 does not blend siblings; input would need forwarding); visual hosting (`CompositionController`: all mouse, pointer, cursor, drag and accessibility handling would be ours; the engine is built on child windows, ADR 0023); popovers in a second Tauri window (a second privileged webview, about 60-100 MB, ACL for a second label); a child webview per popover (same).

Rules for both techniques:

1. **Registry** `lib/overlays.svelte.ts` (built by DS-3, contract in `design-system.md` 5.7): `add(el, {kind, radius, close}) → remove`, `list`, `onchange` (add, remove, `ResizeObserver` of the element), `closeFloating`. `Menu`, `ContextMenu`, `Popover`, `PickList`, `Dialog`, `Window`, `Tip` and `NoticeCard` register themselves; nothing else floats. `close` comes from the root wrapper through context (it sets the root's `open`), never by a synthetic Escape, which would reach the chat's Stop. The pane no longer watches `document.body` with a `MutationObserver` (§9 row 5): a chat that streams beside the page must cost the pane nothing.
2. **Hole geometry.** CSS rectangles of the elements, at most 8, with their corner radius (12 for popovers), converted with outward rounding (floor the start, ceil the end) so no page pixel shows at the edge. `place(rect, active, holes)`; the region is rebuilt only when it changed and always after the rectangle changed (region coordinates are the window's). No holes: region `NULL`.
3. **Looks in a hole.** The shadow cannot fall on the page, so an element over the pane has its `lineStrong` border and no shadow (**Deviation** from the pictures, which show one; in the picture mode it is there). Open and close animations of `menu` and `popover` are off while `html[data-pane-live]` is set: a scaled element inside a full-size hole would show `ground` around it. The slot paints `ground` so the 1 px stair of the region's corner is neutral.
4. **Picture mode.** Steps: `covered = true`; capture; `await img.decode()`; show the `<img>`; next frame; hide the HWND. If no picture came within 150 ms the HWND is hidden anyway and the slot shows `ground` (never a menu under the page; the engine's own 5 s deadline stays). Thaw: place, keep the picture 700 ms. While covered the tab counts as shown, so it is never suspended (§9 row 1). `browserPane.refresh()` takes a new picture while covered (zoom in fallback mode).
5. **Closing.** The main document gets `blur` when the engine's window takes the keyboard focus (a click in the page) and when another app comes forward. `overlays.closeFloating()` closes menus and popovers on it, as native menus do. Dialogs stay.
6. **Focus of the app window.** A focused page must not count as "the window is not focused" (§9 row 7): `win.focused = the document has the focus or engineFocused`: SH-1 gives `stores/window.svelte.ts` that second input, BR-4 feeds it from `EngineEvent::Focused` and the new `Blurred`.
7. **What stays a strip.** Questions, notes, downloads and Find take their own height between bar and slot and never lie over the page.
8. **First paint.** The engine's window is placed for the first time when `TabInfo.ready` is true (first `ContentLoading`), so the host window's background never flashes; the host class uses no brush (`com.rs:76` is white today).
9. **Scheme.** `browser_set_theme` sets the profile's `PreferredColorScheme` (Black → dark, Fog → light, System → auto), so pages, the engine's context menu and its `<select>` popups follow the app.

### 2.1 Layout

```
title bar 44 (tabs)                                    shell area
bar 46, border top and bottom 1 px line, ground
[Find strip 46]  [question or note strip ≥48]  [download strips 40 each]
slot (engine) or PageState
```

The view is `flex column` on `ground`; `data-browser-view`, `data-browser-bar`, `data-browser-slot`, `data-browser-address` stay as hooks. In the pictures (1442×902, 1 px frame) the bar is rows 45-90 with its lines at 45 and 90, the field rows 52-83 from x 387, a popover's top edge lies on the bar's bottom line (y 90), a strip is rows 91-138.

**Bar** (`BrowserBar.svelte`): height 46, padding 0 10, gap 2. Left to right:

| Part | Size | Icon (lucide) | Words |
|---|---|---|---|
| Back, Forward | 30×30, radius 6, icon 17, `textMuted`; hover `hover` + `text`; disabled opacity .38, no pointer | `arrow-left`, `arrow-right` | tooltip "Back", "Forward" |
| Reload / Stop | same | `rotate-cw`; while `info.loading` `x` | "Reload" / "Stop" |
| Address field | flex 1, margin 0 8, height 32, radius 8, `card`, border 1 `line` (editing: `text`), padding 0 5 0 4, gap 9 | | §2.2 |
| Beside the chat | 30×30, icon 17; on: colour `text` | `columns-2` | "Beside the chat" / "Only the page" |
| Identity | height 30, padding 0 9, gap 7, 12.5/500, `textMuted`, radius 8, max width 170, ellipsis; hover `hover` + `text` | ring 20, name, `chevron-down` 12 | tooltip "Signed in as" |
| More | 30×30; open: colour `text` | `ellipsis` | "More" |

A file tab has no identity button. Under 560 px of bar width the identity shows the ring and chevron only. Focus ring: 2 px `primary`, offset 1.

### 2.2 Address field (`AddressField.svelte`, all `web*`)

**At rest with a page:** site button 26×24, radius 6, icon 15 `textMuted` (hover `hover`, `text`), then the address in one ellipsised line: host (with port) 600 `text`, rest `textFaint`. `https://` and, for this computer, `http://` are not shown; for an unencrypted other host `http://` precedes the host in `attentionText`. The host is the engine's punycode spelling. At the right end: the Offline/Web chip (files) or the blocked mark.

| Site state | Icon | Tooltip and popover line |
|---|---|---|
| https | `lock` | Encrypted |
| http, other host | `triangle-alert` in `attentionText` | Not encrypted |
| bad certificate | `triangle-alert` in `attentionText` | Certificate is not valid |
| loopback | `laptop` | This computer |
| file | `file` | A file of this project (popover line "Offline" while offline) |
| nothing loaded | `search`, not a button | |

Blocked mark: 24 high, padding 0 7, radius 6, `ban` 15, `textMuted`, only while `page.blocked.length > 0`; tooltip "Blocked on this page"; opens the site popover.
Offline chip: same box, `wifi-off` 14 + "Offline" 12.5; with web access `wifi` + "Web" in `attentionText`; opens the site popover.

**Editing** (focus, click, Ctrl+L): an input over the same box, the whole address selected; border `text`. Placeholder "Type an address or search", `textFaint`. `spellcheck=false`, `autocomplete=off`. What is typed stays until the page moves or Esc.

**Drop-down** (`AddressMenu.svelte`, a `PickList` that starts without a highlight, which the design system's has to allow; `role=listbox`, the input is `role=combobox`): left and right edges of the field, top = field bottom + 6, `card`, border `lineStrong`, radius 12, padding 6. Row: min height 36, padding 6 10, gap 11, radius 6, icon 16 `textMuted`, text, second part `textFaint`; hover `hover`, keyboard highlight `selected`.

| Field | Rows |
|---|---|
| empty, blank tab (`web0`) | local servers: `laptop`, `localhost:5173`, project name. None running: no drop-down, the tab is blank |
| text that is a search, engine `ask` (`webq`) | label "Search with" (12.5 `textFaint`, padding 8 10 4), then `search` DuckDuckGo, Google, Bing |
| text that is a search, engine set | one row: `search`, the text, engine name faint |
| text that is an address | on a blank tab, local servers whose `host:port` or project name contains the text; otherwise nothing |

Search or address is decided by `inputKind(text)` in TS, the twin of Rust `policy::input_kind`; both run the same table `fixtures/browser/input-kinds.json`. Rust decides finally.

Keys: ArrowDown/Up move the highlight (no row is highlighted at first), Enter = highlighted row, else go; Enter on a search with `ask` only highlights the first row (nothing is sent before a choice); Tab leaves; Esc closes the drop-down, a second Esc restores the address and blurs. Picking an engine: `browser_set_settings({search})`, then `go(text)`. After a go the field blurs and the page gets the keyboard focus when it is `ready`.

Choosing a local server opens it as the identity on the chip. The list refreshes every 2 s only while a blank tab is on screen and the window is visible; nothing polls otherwise.

### 2.3 Site popover (`SitePopover.svelte`, `webi`, `webn`)

330 wide, left edge of the field, top = field bottom + 6, padding 14, `card`, `lineStrong`, radius 12. `role=dialog`, focus inside, Esc returns to the button.

1. Header: icon 17, gap 12; host (`dir/name` for a file) 600 ellipsis; second line the state, `textMuted`.
2. Groups, each: label 600 13 px (padding 14 0 6) and a bordered list (radius 8 as the design system has it, 10 in the picture; border `line`); row min height 38, padding 0 12, gap 11, 13 px, icon 15 `textMuted`; a removable row ends with a 26×26 `x` 14 "Forget".

| Group | Rows | When |
|---|---|---|
| Allowed | remembered `allow` rules of this origin and identity (Camera, Microphone, Location, Clipboard) with Forget | web |
| Blocked | remembered "never" rules with Forget; then what this page was refused, label by kind, the other host after it in `textFaint` when it is not the page's own; the reason is the tooltip; list scrolls above 240 px | any refused |
| Loads from | `info.web` | file with web |
| Wants to load from | `wantedHosts` | file that asked |

3. Buttons, full width, 32 high, margin-top 12: "Allow these sites" (primary) while there is a wanted host; "Go offline" (quiet) while the web is on. With `managed.blockExternal` no button and one muted line "Your organization keeps files offline".

Kinds: Notifications, Pop-up window, Page, Embedded page, Request, Download, Message, Certificate, Client certificate, Sign-in prompt, Another program, Screen sharing, Saving, Sensors, File access, Fonts, MIDI, Window placement, Autoplay, Permission (unknown). The engine must report the permission kind (§9 row 9).

### 2.4 Identity menu (`IdentityMenu.svelte`, `webp`)

230 wide, right edge of the button, top 38 from the button's top, padding 6. `role=menu`, `menuitemradio`. Rows: min height 40, padding 6 10, gap 12: ring 24, name, `check` 16 on the current one. Line 1 px `line`, margin 6 10. Private: `eye-off` 22. It only picks: a click sets `setIdentity`, the page opens again at its address as that identity (history of the old one is gone); on a blank tab the field gets the focus. A pick is not confirmed. Private keeps nothing: one InPrivate environment for all Private tabs, gone when the last one closes and at exit. Only Git profiles and Private are listed; a repository that uses Git's own settings adds nothing. No Git profile exists: the chip is plain "Private" without a chevron or menu. The chip looks the same in every state; no state, error or limit offers another identity (C5).

New tab identity, first that fits: (1) for a link, the only Git profile that has the link's host connected; (2) the Git profile of the project in view (`profileOfProject(layout.projectId)`: that of its root repository, else the only one its repositories share); (3) the identity used last in this run; (4) the first Git profile; (5) Private. A popup keeps its opener's.

### 2.5 More menu (`MoreMenu.svelte`, `webm`)

250 wide, right edge of the button, padding 6, rows min height 36, padding 6 10, `textFaint` 12.5 key at the right.

| Row | Key | Notes |
|---|---|---|
| Find in page | Ctrl F | opens the Find strip |
| Zoom (`Menu.Stepper`): `−`, value (46 wide, centred, tabular), `+` | | row 38 high, padding 0 4 0 10, buttons 30×30 icon 15; the menu stays open; the value is a button that resets to 100 % when it is not 100; ArrowLeft/Right on the row step |
| line | | |
| Copy address | | file: "Copy path" |
| Open in system browser | | link dialog (§2.10); not for a file |
| Developer tools | F12 | a window of its own |

On a blank tab every row is disabled (.45). Nothing else is in this menu: a new tab is the `+` menu, settings are Settings.

### 2.6 Strips (`AskStrip.svelte`, `DownloadStrip.svelte`, `NoteStrip.svelte` over the design system's `QuestionStrip`; `weba webd webx weby`)

`card`, border-bottom `line`, min height 48, padding 8 12 8 18, gap 12, icon 17, text flex 1 wrapping (gap 1 10, line height 1.45), buttons 30 high 12.5/500 padding 0 9.

| State | Icon | Text | Right |
|---|---|---|---|
| camera / microphone / location / clipboard | `video` / `mic` / `map-pin` / `clipboard`, `attentionText` | **host** wants to use your camera / wants to use your microphone / wants to know your location / wants to read your clipboard | checkbox 15 (radius 3, border 1.5 `lineStrong`) "Remember" 12.5 `textMuted`, Block (quiet), Allow (primary) |
| download | `download` | **trace.zip** `textMuted` "2.4 MB from host" | Cancel (ghost), Save (primary) |
| download that runs | `shield`, `attentionText` | **setup.exe** `textMuted` "18 MB from host" `attentionText` "It can run a program on this computer" | Save anyway (ghost), Cancel (quiet) |
| alert, confirm | `circle-help` | `textMuted` "host says" then the page's words (pre-wrap, max 120 px, scroll, selectable) | Mute this page (ghost), Cancel (quiet, not for alert), OK (primary) |
| prompt | same | + input 30 high, radius 8, `lineStrong`, max 360, Enter = OK | same |
| leaving | same | Leave this page? What you entered may be lost. | Stay (quiet), Leave (primary) |
| saved | `check`, `okText` | **trace.zip** `textMuted` "saved to Downloads" | Show in folder (quiet), `x` |
| saving | `download` | **trace.zip** `textMuted` "1.2 of 2.4 MB"; 1 px `text` hairline at the bottom, width = share | Cancel (ghost) |
| not saved | `circle-x`, `errorText` | **trace.zip** was not saved completely | `x` |
| refused address or call | `ban` `textMuted` | the sentence of the code | `x`; for a vendor host "Open in system browser" (quiet) |

Answers map to the engine's four: Block = `refuse`, Block + Remember = `remember(false)`, Allow = `accept`, Allow + Remember = `remember(true)`. The checkbox starts off. Nothing answers by itself, Esc and Enter outside a button do nothing, and no "yes" counts within 500 ms of the strip's appearance. One question at a time, oldest first, no count. Downloads: at most three strips, newest first; they show in whichever browser tab is on screen. The role is the primitive's (`alertdialog` without a focus trap); a strip is never in the registry (rule 7 of §2.0). The tab shows the amber dot (`attentionFill`, 8 px) in place of its icon while one of its questions waits.

### 2.7 Find strip (not drawn; same language)

Under the bar, height 46, `card`, border-bottom `line`, padding 0 12 0 18, gap 12: `search` 15, an input without a box (13.5, flex 1, placeholder "Find in page"), count `textMuted` tabular ("3 of 12", "No results" when the text is not empty and the count is 0, nothing while empty), then 30×30 `chevron-up` "Previous" (Shift Enter), `chevron-down` "Next" (Enter), `x` "Close" (Esc). Ctrl+F opens it, focuses and selects the text; 120 ms after the last key it searches. It closes on a navigation to another document. Esc closes it and gives the page the focus. Works for a blank tab: no.

### 2.8 Page state (`PageState.svelte`, `webe`)

`ErrorState`, `EmptyState` and `LoadingState` at scale `page`: centred column in the slot, gap 14, padding-bottom 120, heading 21/600 −.015em, optional `textMuted` paragraph max 440, one 32 px quiet button.

| State | Heading | Paragraph | Action |
|---|---|---|---|
| refused / timeout / notFound / other / disconnected | `{host} did not answer` / `{host} took too long to answer` / `{host} was not found` / `{host} did not open` / `There is no connection` | | Reload |
| certificate | `{host} has no valid certificate` | | Reload |
| crashed | This page stopped | | Reload |
| browserEnded / closed by the app | The browser of {name} stopped / This page was closed | | Open again |
| starting, after 300 ms | spinner 22, then "Starting the browser" (13.5 `textMuted`) | | |
| first address refused: vendor | `{host} does not open here` | AI vendor sites stay closed in this browser. | Open in system browser |
| first address refused: other code | the sentence of the code | | |
| guard | The browser cannot start | every reason on its own line, mono 12.5, selectable | Try again |
| runtime missing / folder in use / folder / not tied / tampered / timeout / stopped | one sentence each (§5.4) | | Try again |
| tab limit | Twelve pages are open | Close one first. | Try again |
| file gone | This file is no longer there | | |
| unsupported | The browser does not run on this system | | |
| blank tab | nothing (`ground`) | | |

No state offers another identity or account. The engine's own error page stays off. `browser_status` failed: "The browser did not answer", Try again. A page in HTML fullscreen fills the slot only (the engine's default).

### 2.9 Beside the chat (`webs`)

`layout.split` (shell: `setSplit(on)`, one per window, kept in `monolith.layout.v3`). On while the active tab is a browser tab and a chat is open: the first tab's chat takes `max(360px, 42%)` on the left with a 1 px `line` border at its right, the browser view the rest; the terminal panel spans both. The chat keeps its mounted view (scroll, draft, live rows); its 46 px header shows title, account chip and chat menu, no panel buttons; no right panel. Its row is highlighted in the side bar. The button is disabled (.38) with the reason as its tooltip and only the page shows when the content column is narrower than 760 px ("The window is too narrow") or no chat is open ("No chat is open"); the preference stays. A click on a chat row, a Search result or Ctrl+J changes the chat beside the page (B8); a click on the chat tab, New chat or Inbox shows that view alone, the browser tab brings the split back. Keys belong to the column that has the focus (§2.12).

### 2.10 Link dialog (`webu`)

500 wide, radius 14, `card`, border `lineStrong`, padding 22, gap 16, backdrop `rgb(0 0 0/55%)`. Heading 19/600 "Open {host}?". The full address: mono 12.4, `text`, box radius 8 border `lineStrong` padding 8 11 min height 36, `overflow-wrap:anywhere`, max 144 px scroll, selectable; `http://` in `attentionText`. Row: Cancel (ghost), spacer, System browser (quiet), Open here (primary, initial focus). Opened from the More menu of a page: no "Open here", System browser is primary. `browser_check(url)` runs when it opens; "Open here" is disabled until it answers and removed when refused (vendor host, managed policy, app port) or the engine is unavailable; System browser is then primary. A link that cannot be opened at all: heading "This link does not open", the reason, Close. Enter = focused button, Esc = Cancel. Every entry point in §1.1 stays.

### 2.11 Settings › Browser (`sweb`)

Page of the settings window (settings area owns the frame): heading "Browser", `CardList`s of `SettingRow`s (radius 8, `card`, rows padding 11 14, gap 13) with `Select`, `Switch` and `IconButton`.

1. **Search**: "Search with" + select button 30 high "Ask ▾"; menu Ask, DuckDuckGo, Google, Bing.
2. **Stay signed in**: one row per Git profile: ring 24, name, switch 34×20, 30×30 `ellipsis` whose menu has "Clear data…" → confirm dialog (440 wide) "Clear {name}'s data?" / "Its pages close. Sign-ins, storage and site answers are deleted." / Cancel, Clear data (danger). The switch is off by default; its tooltip: "Other programs of this Windows account can read kept sign-ins". No Git profile: one muted row "No Git profile yet" with "Git profiles" (opens that section).
3. **Allowed to sites**: one row per rule over all profiles: host (`http://` kept for an unencrypted other host), `textMuted` feature ("Camera"; a "never" rule reads "Camera, blocked"), `x` "Forget". The profile's ring (18) stands before the feature only when more than one profile has rules. Empty: one muted row "None".
4. **Sends data to Microsoft**: SmartScreen (second line "Checks the addresses you open") off; Protection lists on. While a running profile still has the old choice, the changed row's second line is "Open pages keep the old setting until they are closed" (`status.stale`).
5. **From an AI account**: only while old kept identities exist: label of the AI account (or "A removed account"), select "Move to ▾" (Git profiles without kept data), `x` "Delete" with the same confirm dialog.

Until the first status answer each card holds one muted row "Loading"; a status that cannot be read: one row "Could not be read" with "Try again". A failed write: an `errorText` 12.5 line under its row ("Some files are still held. They go when Monolith starts again.").

### 2.12 Keyboard

Pane keys act when the event came from the page, or the focus is inside `[data-browser-view]`, or the split is off; in the split they never act while the chat has the focus. Global keys stay the app's everywhere. Every Esc handled in the browser view stops propagating, and the chat's own Esc, Ctrl+Enter, Ctrl+Backspace and Ctrl+Period act only while the focus is inside the chat column (chat area): beside a page they must never stop a turn or answer a card. For the shell's keymap this means: `keymap.match(e, { chat })` gets `chat: false` for every event in `browser.pageKeys` and whenever the focus is not in the chat column, and `keymap.engineChords()` never contains an action of the `chat` group (Send, New line, Allow once, Deny, Stop), whatever the user bound it to.

| Key | Action |
|---|---|
| Ctrl+L | address |
| Ctrl+T | new browser tab |
| Ctrl+R, F5 | reload (Esc while loading and focus in the view: stop) |
| Alt+Left / Alt+Right | back / forward |
| Ctrl+F, F3, Shift+F3 | Find strip, next, previous |
| Ctrl+Plus, Ctrl+Minus, Ctrl+0 (main and numeric keys), Ctrl+wheel | zoom in, out, reset; the menu's value follows |
| F12 | developer tools |
| Shift+F10, right click in a page | context menu |
| Ctrl+Shift+B | last browser tab and back (app key, unchanged) |

Zoom steps: 25 33 50 67 75 80 90 100 110 125 150 175 200 250 300 400 500.

### 2.13 Tabs (`tabs`)

30 high, radius 6, padding 0 11, gap 8, max 230; active `selected`. Icon 15: `globe`, `file` for an HTML file, `eye-off` for Private, the amber dot while a question waits. Title: page title, else host, else "New tab". Close mark 20×20 at the right on the active tab and on hover. No favicon, no profile colour. A web page's tab is never stored, an HTML file's is. The shell draws the strip; this area supplies `TABS.browser` in `components/shell/registry.ts`: `{ view: BrowserTab, icon, panels: false, keep: 'never', mark, title, tip }` (`mark` is `needs` while a question of the tab waits, `tip` is the address).

### 2.14 Screen index

| Screen | What it shows, exactly | Where | Snapshot |
|---|---|---|---|
| `web0` | Tab "New tab" (globe). Back, Forward, Reload off (.38). Field focused: border `text`, `search` 15, caret, placeholder. Drop-down 855 wide with two servers, 84 high inside. Split, identity, More at the right. Slot `ground`; no engine process runs | 2.1, 2.2 | `ref:web0` |
| `webq` | The typed words in the field, drop-down "Search with" and three engines. Nothing was sent | 2.2 | `ref:webq` |
| `web` | `laptop`, **localhost:5173** `/sessions`; Back on, Forward off; the page from y 91 | 2.1, 2.2 | `ref:web` |
| `webs` | Chat 42 % with its header (title 22 px from the edge, account chip, menu; no panel buttons), page 58 % with its own bar; split button in `text`; the chat's row selected in the side bar | 2.9 | `ref:webs` |
| `webi` | `lock`, host, blocked mark at the field's right end; site popover 330×185: host, "Encrypted", "Blocked": Notifications, Pop-up window | 2.3 | `ref:webi` |
| `webp` | Identity menu 230 wide: rings Pe, Wo (checked), OS, line, Private | 2.4 | `ref:webp` |
| `webm` | More menu 250 wide: Find in page `Ctrl F`, Zoom − 100% +, line, Copy address, Open in system browser, Developer tools `F12` | 2.5 | `ref:webm` |
| `weba` | Amber dot on the tab; strip 48: camera in amber, "**localhost:5173** wants to use your camera", Remember, Block, Allow | 2.6 | `ref:weba` |
| `webd` | Amber dot; "**trace.zip** 2.4 MB from localhost:5173", Cancel, Save | 2.6 | `ref:webd` |
| `webx` | Amber dot; amber shield, "**setup.exe** 18 MB from localhost:5173", amber "It can run a program on this computer", Save anyway (ghost), Cancel (quiet) | 2.6 | `ref:webx` |
| `weby` | Amber dot; `circle-help`, "localhost:5173 says" muted, the page's words, Mute this page, Cancel, OK | 2.6 | `ref:weby` |
| `webl` | Tab with a file icon; `file`, `docs/` faint **report.html**, chip "Offline"; no identity button | 2.2 | `ref:webl` |
| `webn` | Site popover over it: "docs/report.html", "Offline", "Wants to load from" two hosts, full-width "Allow these sites". After it: chip "Web" in amber, popover "A file of this project", "Loads from", "Go offline" | 2.3 | `ref:webn`, `browser-web-on` |
| `webe` | Tab "localhost:3000"; Back and Forward off, Reload on; heading "localhost:3000 did not answer", Reload | 2.8 | `ref:webe` |
| `webu` | Dialog 500 wide over the dimmed chat: "Open tracker.example.org?", the address, Cancel, System browser, Open here | 2.10 | `ref:webu` |
| `sweb` | Settings, Browser: four cards (the picture shows two switches on; the default is off) | 2.11 | `ref:sweb` |
| `tabs` | A browser tab among others: globe, title, no favicon, no colour | 2.13 | `ref:tabs` (shell) |

### 2.15 Context menu in a page (not drawn)

The engine's default menu with everything removed but: back, forward, reload, undo, redo, cut, copy, paste, pasteAndMatchStyle, selectAll, spellCheck, copyLinkLocation, copyImage, copyImageLocation, inspectElement; plus, on a link, "Open link in new tab" (a custom item → a tab of the same identity through the policy). Never: save items, print, share, translate, search, send, web capture, read aloud, view source, openLinkInNewWindow, extension items. Local pages: the same without "Open link in new tab".

---

## 3. Remove

Grep over `crates`, `apps/desktop/src`, `apps/desktop/src-tauri/src`, `scripts` (2026-11-24): every name below is used only in the files listed.

| What | Files that go or change |
|---|---|
| Do Not Track: `do_not_track`, `doNotTrack`, capability, `DNT` header path | `engine.rs`, `windows/{args,mod,tab,live}.rs`, `choices.rs`, `browser/tests.rs`, `BrowserSettings.svelte`, `store.test.ts`, mocks, `en/browser.ts` (`browser.setting.dnt*`). `tab.rs:619-622,672` (pattern `*`, header) and the DNT half of `choices_and_suspended_tabs` |
| "Web links of a chat": `linksInPane`, `links_in_pane` | `choices.rs`, `browser/tests.rs`, `BrowserSettings.svelte`, `LinkDialog.svelte`, mocks, `store.test.ts`, `browser.setting.links*`, `browser.link.as` |
| First-use questions: `smartScreenAsked`, `askSmartScreen`, `answerSmartScreen`, `Page.waiting`, `keepAsked`, `askKeep` | `choices.rs`, `identity.rs`, `browser/mod.rs`, `store.svelte.ts`, `port.ts`, `BrowserStrips.svelte`, `PageState.svelte`, mocks flags `browser-first`, `browser-keep`, tests "asks about SmartScreen", "asks about cookies", `browser.smart.*`, `browser.keep.*`, snapshot scenarios `browser-first-use`, `browser-keep` |
| Favicons: capability `icons`, `EngineEvent::Icon`, `MAX_ICON`, `ask::icon`, `is_small_png`, `add_FaviconChanged`, `Page.icon` | `engine.rs`, `windows/{mod,tab,ask,live}.rs`, `browser/events.rs`, `store.svelte.ts`, `TabStrip.svelte`, mocks; the `base64` dependency leaves `monolith-browser` (the icon is its only use; the desktop crate keeps it for capture) |
| Custom search: `SEARCH_ENGINES`, `searchChoice`, `check_search` export, code `searchAddress` | `model.ts`, `model.test.ts`, `BrowserSettings.svelte`, `choices.rs:90`, `lib.rs:48` (kept `pub(crate)` for the template test), `browser.setting.search.custom`, `.address`, `browser.error.searchAddress` |
| Delete identity: `browser_delete_identity`, `deleteIdentity` | `choices.rs`, `ipc.rs:414`, `acl_commands.rs:252`, `port.ts`, `store.svelte.ts`, mocks, click list in `browser/tests.rs`, `browser.delete.*`, `browser.identities.delete`. The folder goes when the Git profile is removed (§6.2) |
| AI-account identities: `Identity::Account`, `Identity::Clean`, `account()`, `CLEAN` (TS), `BrowserDeps.account` | `identity.rs`, `data.rs`, `guard.rs`, `sites.rs`, `approvals.rs`, `args.rs`, `live.rs` (27 places), `browser/{mod,choices,events,tests}.rs`, TS `model`, `store`, tests, `TabStrip.svelte`, `LinkDialog.svelte`, `stores/index.ts:96-99` |
| New-tab text, "Clean", blocked popover, chips | `IdentityChip.svelte`, `LocalWebChip.svelte`, `BrowserStrips.svelte`, `BrowserSection.svelte` (files deleted); `browser.start.*`, `browser.identity.{clean,cleanNote,local,heading,note,reopens,kept,notKept}`, `browser.local.*` (all but the new words), `browser.blocked.{one,count,title,times}` |
| `MutationObserver` on the body, `OVERLAYS` selector list, `CUTS` | `pane.svelte.ts` (registry instead); `[data-context-overlay]` goes with the floating panel (shell area) |
| Unused keys today | `browser.open`, `browser.download.size` (no literal use; `browser.ask.*` and `browser.download.<state>` are used through templates) |
| Snapshot scenarios | `browser-file`, `browser-web`, `browser-identity`, `browser-narrow` replaced (§5.5) |

Settings rows: `browser.settings` loses `smartScreenAsked`, `doNotTrack`, `linksInPane` (unknown fields are ignored on read); `browser.identity.acct-*` rows are deleted or moved by the migration; `browser.identity.*` values lose `keepAsked`.

Not removed: `approvals.rs` (agents' data model, W5-01/02, "Not drawn" but planned).

---

## 4. Keep and restyle

| Function | Where it goes |
|---|---|
| Engine isolation, URL policy, request filter, resolver rules, kill-on-close job, start guard, exclusive folder claim, crash-dump bounds, retention at exit and start | unchanged |
| 500 ms settle, one click per answer, page's words quoted, 4 waiting questions, 12 tabs | strips |
| Local pages offline, named hosts only, link out of a local page → link dialog | site popover, link dialog |
| Popups as tabs of the opener's identity; page that closes itself closes its tab | store, unchanged |
| Suspend hidden tabs after 60 s | store; a covered tab is not hidden |
| Web pages never in layout storage; reopen within the run | `storable`, store, unchanged |
| Entry points "Open in browser" for HTML files: `+` menu File (an HTML file opens in the browser), Files tree context menu, chat path menu | `browser.openFile(target, name)` is the one API; the tree's plain click stays the editor unless the files area decides otherwise |
| Palette action | one action "Browser" |
| Managed keys mirrored | unchanged |
| `browser_focus`, `focusLeaves` | unchanged |

---

## 5. Build, frontend

### 5.1 Files

```
lib/overlays.svelte.ts            the registry (DS-3, §7)
lib/browser/model.ts              trimmed; + inputKind, ZOOM_STEPS, zoomStep, siteState, identityKey
lib/browser/port.ts               §6.4 calls
lib/browser/store.svelte.ts       Page, BrowserStore
lib/browser/pane.svelte.ts        PaneController v2 (holes, picture)
lib/browser/address.svelte.ts     AddressState: draft, rows, highlight, keys
lib/browser/servers.svelte.ts     LocalServers: list, start(), stop()
lib/browser/split.ts              besideState({kind, split, chatOpen, width}), chatWidth(width)   (made by SH-2)
components/browser/
  BrowserTab.svelte  BrowserTabView.svelte  BrowserBar.svelte
  AddressField.svelte  AddressMenu.svelte  SitePopover.svelte
  IdentityMenu.svelte  MoreMenu.svelte  FindStrip.svelte
  AskStrip.svelte  DownloadStrip.svelte  NoteStrip.svelte
  PageState.svelte
components/settings/browser/BrowserSection.svelte  ClearDataDialog.svelte  OldIdentities.svelte
components/LinkDialog.svelte      rewritten
```

Props: `BrowserTab` takes the shell's `TabViewProps {tab, visible}`; views are not kept mounted (`keep: 'never'`), so a half-typed address, the Find text and the scroll of the site list live on `Page`. `BrowserBar {page}`, `AddressField {page}`, `SitePopover {page, open}`, `IdentityMenu {page}`, `MoreMenu {page}`, `FindStrip {page}`, `AskStrip {page, prompt}`, `DownloadStrip {download}`, `NoteStrip {page}`, `PageState {page}`. Built of `Bar browser`, `IconButton`, `Tip`, `Menu`, `Popover info`, `PickList`, `QuestionStrip`, `Checkbox sm`, `ErrorState`, `LoadingState`, `Dialog`, `CardList`, `SettingRow`, `Select`, `Switch`, `ProfileRing`; no raw control (lint). All read `browser`, `browserPane`, `layout`, `gitProfiles` from `$lib/stores`. `BrowserTabView` keeps its lazy chunk and the `vite.config.js` warm-up list.

### 5.2 Store

```ts
export type Identity = { kind: 'git'; id: string } | { kind: 'private' }
  | { kind: 'localPages' } | { kind: 'localWeb'; id: number };          // from bindings

class Page {  // added
  find = $state<{ text: string; active: number; count: number } | null>(null);
  readonly address = new AddressState();      // survives a tab switch
  get zoom(): number            // info?.zoom ?? 100
  get ready(): boolean          // info?.ready
}
interface BrowserDeps {          // replaces account()
  project(): string | null;                   // layout.projectId, the project in view
  profiles(): readonly { id: string; label: string }[];   // in Settings order; the mark is GitProfileMark (git-profiles.md 2.0)
  profileOfProject(projectId: string): string | null;   // git-profiles.md 2.6
  profileOfHost(host: string): string | null;   // the only profile with that host connected
}
class BrowserStore {  // added or changed
  defaultIdentity(host?: string): Identity;
  open(url: string, opts?: { identity?: string | null }): string;   // a new tab, for other areas (pull requests); an unknown id counts as none
  openFind(id); find(id, text); findStep(id, 1 | -1); closeFind(id);
  zoom(id, step: 'in' | 'out' | 'reset');
  rules(identity): readonly SiteRule[];  loadRules(identity): Promise<void>;
  pageKeys: WeakSet<Event>;              // chords that came from a page
  focusedTab: number | null;             // from focused / blurred events
}
```

Page-own chords that leave the focus in the page (`stores/index.ts:100-109`): reload, back, forward, devtools, zoom. Ctrl+F moves the focus to the app first. `chordEvent` learns `0x72` F3, `0xBB` Equal, `0xBD` Minus, `0x6B` NumpadAdd, `0x6D` NumpadSubtract, `0x60` Numpad0 (Digit0 is there).

`PaneController` v2: `attach`, `detach`, `update()` (called by the registry, the slot's `ResizeObserver`, window resize), `refresh()`, state `frozen`, `covered`. Mode: any intersecting `dialog`/`sheet` → picture; else intersecting `menu`/`popover`/`notice` → holes when `status.capabilities.cutouts`; without it picture for menus and popovers, a shorter slot for notices. Calls stay one at a time, last wanted place wins; the tab reported as shown while covered is the covered one.

```ts
// PaneController v2, the one place that decides what the engine's window shows
update() {
  const slot = rectOf(this.#slot);
  if (!slot || this.#tab === null || this.#hold) return this.#send(HIDDEN);
  const over = overlays.list.filter((o) => o.kind !== 'tooltip' && touches(slot, o.el.getBoundingClientRect()));
  const still = over.some((o) => o.kind === 'dialog' || o.kind === 'sheet'
    || (!this.caps.cutouts && o.kind !== 'notice'));
  if (still) { if (!this.covered) void this.#freeze(); return; }   // capture, decode, show, next frame, hide; 150 ms cap
  this.#thaw();
  this.#send(this.caps.cutouts
    ? { rect: slot, tab: this.#tab, holes: holesOf(over) }
    : { rect: above(slot, over), tab: this.#tab, holes: [] });      // only notices are left: the slot ends above them
}
// `hold` is: no engine tab, an error, a crash, or not ready yet (PageState shows instead).
// `shown(tab)` is reported while frozen too, so nothing on screen is suspended.
```

`AddressState` (pure, tested without a window): `draft: string | null`, `open`, `highlight = -1`, `rows(ctx)` with `ctx = { blank, engine, servers, engines }`, `key(e) → 'go' | 'pick' | 'close' | 'restore' | null`. `AddressField` renders it and calls `browser.go`, `browser.setSearch`, `browser.newTab`. `servers.start()` runs while `blank && visible && win.visible`, calls `port.localServers()` at once and every 2 s, and drops its answer when stopped.

### 5.3 Split

The shell owns `layout.split`, `setSplit`, the storage and the two columns in `components/shell/CenterArea.svelte`; this area owns the rule, the button and what happens inside (BR-4).

- `browser/split.ts` (pure, with a test; SH-2 creates it): `besideState({ kind, split, chatOpen, width })` → `'on' | 'off' | 'narrow' | 'noChat'` (760 px of the content column), `chatWidth(width) = max(360, round(width * 0.42))`. `CenterArea` and `BrowserBar` read both, so the numbers exist once.
- The chat's section stays mounted (`keep: 'always'`), is visible and not inert, with `right: calc(100% - chatWidth)`; the browser section gets the matching `left`. `HeaderBar` drops `PanelButtons`.
- `layout.showChat(id, projectId)` leaves the active browser tab active while the split shows (B8): `strip.showChat(s, id, { stay })`. The chat tab, New chat and Inbox activate as usual.

### 5.4 i18n (`en/browser.ts`, prefix `browser.`)

Keys: `newTab`, `bar.{back,forward,reload,stop,address,site,blocked,beside,onlyPage,narrow,noChat,identity,more,placeholder}`, `state.{encrypted,plain,certificate,computer,file,offline}`, `chip.{offline,web}`, `menu.searchWith`, `site.{allowed,blocked,loads,wants,allow,offline,forget,managed}`, `kind.*` (§2.3), `feature.{camera,microphone,location,clipboardRead}`, `identity.private`, `more.{find,zoom,smaller,larger,reset,copy,copyPath,system,devTools}`, `ask.{camera,microphone,location,clipboardRead,remember,block,allow}`, `dialog.{says,fileSays,mute,ok,cancel,input,leave,stay,leaveYes}`, `download.{from,runs,save,saveAnyway,cancel,cancelOf,saved,saving,failed,show,showOf,close}`, `find.{placeholder,count,none,next,previous,close}`, `page.*` (§2.8), `error.*` (same codes as today, one sentence without a full stop, plus `fileGone`), `reason.*` (as today), `link.{title,here,system,cancel,closed,close}`, `settings.{search,searchWith,ask,stay,stayHint,clear,clearTitle,clearBody,sites,blockedRule,none,microsoft,smart,smartNote,lists,stale,held,old,removedAccount,moveTo,delete,noProfiles}`. No sentence that only explains.

### 5.5 Mocks and pictures

`dev/mocks/browser.ts`: identities `git:g1,g2,g3` + `private`, one flag per screen id, a fake find (counts occurrences in the mock lines), zoom, holes drawn with `clip-path` on the mock page box, two local servers, a legacy row. Its part of the shell's reference world (`dev/mocks/reference.ts`, flag `ref`): the pages, tabs and questions of §2.14. Scenes in `scripts/ui/browser.mjs` (the shell's split of `ui-snapshot.mjs`): `ref:<screen id>` for every id in both themes with `data-measure` on bar, field, strip, popovers and their rows, plus `browser-find`, `browser-prompt`, `browser-leave`, `browser-saving`, `browser-guard`, `browser-narrow-split`, `browser-web-on`, `browser-long-address`, `browser-list-narrow`.

---

## 6. Build, backend

### 6.1 `monolith-core`

`id_type!(GitProfileId)` in `ids.rs` with `is_valid()` (the `ProfileId` rule: 1-32 of `a-z 0-9 -`, no leading `-`, so a folder name can hold it). Shared with `git-profiles.md` 6.2: GP-1 or BR-1, whoever lands first, adds it. An id is never used again after its profile was removed.

### 6.2 Identities (`identity.rs`, `data.rs`, desktop)

```rust
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum Identity { Git(GitProfileId), Private, LocalPages, LocalWeb(u8) }
// folder(): "git-<id>" | "private" | "local" | "local-web-<n>"
// profile_name(): Git => "account"  (historic: the runtime's profile folder is WV2Profile_account;
//                 renaming it would orphan moved data), Private => "private"
pub struct IdentityPrefs { pub keep_data: bool }          // serde(default), unknown fields ignored
```

Desktop: `BrowserState::new(paths, store, profiles: Arc<dyn BrowserProfiles>)`.

```rust
/// The Git profiles, in Settings order. `Err`: not known now (folders are left alone).
pub trait BrowserProfiles: Send + Sync { fn list(&self) -> Result<Vec<GitProfileId>, StoreError>; }
impl BrowserState {
    /// The Git profile was removed: its browser ends, its folder and choice go. No click needed.
    pub fn retire(&self, id: &GitProfileId) -> Result<(), CommandError>;
    /// Open tabs of a profile, for the words of its remove dialog (`RemovePlan.browserTabs`).
    pub fn tabs_of(&self, id: &GitProfileId) -> usize;
}
```

`retention()` uses `profiles.list()`; `check_identity` refuses a profile that is not listed (`gitProfileGone`, NotFound); `browser_status.identities` = profiles in order, then Private. `GitIdentities` implements the trait and calls `retire` from its remove command (`git-profiles.md` 6.15); until GP-1 is there `NoProfiles` (empty list) is wired and only Private is offered.

**Migration of old data** (`data.rs`, run inside `sweep_once`, before any tab opens):

1. `clean` → `data::delete`.
2. `acct-<id>`: `browser.identity.acct-<id>.keepData == true` → kept as a *legacy identity* (never opened, never listed as an identity, crash reports pruned); otherwise `data::delete` and `setting_delete`. Database not available → left alone.
3. `browser.settings.search` as an old URL: equal to a known template → that engine, else `ask`.
4. `browser.identity.clean` row deleted.

`IdentityView` loses `keep_asked`; `BrowserStatus` gains `legacy: Vec<LegacyIdentity { account: ProfileId, label: Option<String> }>` and `stale: bool`.

`browser_legacy_move(account, profile)` [click]: the legacy folder must exist and not be a link; target identity stopped; refused `identityHasData` when the target is kept and has an engine folder; otherwise the target is deleted, the folder renamed to `git-<profile>` (with `sites.json`), `keepData` stored true, the old row deleted. `browser_legacy_delete(account)` [click].

ADR: a new ADR (next free number, 0025 today) "Browser identities by Git profile", and amendments: ADR 0023 (identities, airspace: holes, what the user may allow), brief §9.6 (folder per Git profile), ADR 0003 T37 (disclosure is the switch's tooltip; no question), T40 (the listener list sends nothing), T42 (SmartScreen is asked nowhere), T44 (the page is live under popovers; the picture only under dialogs). `docs/design/browser.md` is rewritten by the packages, `docs/design/portability.md` §2 gets the listener row, `ide-layout.md` the tab row.

### 6.3 Engine (`engine.rs`, `windows/`)

```rust
pub struct EngineCapabilities { /* − icons, do_not_track */ pub find: bool, pub zoom: bool,
    pub cutouts: bool, pub context_menu: bool, pub local_servers: bool, /* … */ }
pub struct EngineChoices { pub smart_screen: bool, pub runtime_services: bool }
pub struct TabInfo { /* … */ pub zoom: u16, pub ready: bool }
pub enum Refused { /* … */ Sensors, FileAccess, LocalFonts, Midi, WindowPlacement, Autoplay }
pub enum EngineEvent { /* − Icon */ Find { tab: TabId, active: u32, count: u32 }, Blurred { tab: TabId }, /* … */ }
pub struct PixelHole { pub rect: PixelRect, pub radius: i32 }
pub enum FindRequest { Start { text: String }, Next, Previous, Stop }

fn place(&self, rect: Option<PixelRect>, active: Option<TabId>, holes: &[PixelHole]) -> EngineResult<()>;
fn find(&self, tab: TabId, request: FindRequest) -> EngineResult<()>;
fn zoom(&self, tab: TabId, percent: u16) -> EngineResult<u16>;          // clamped 25..=500
fn set_chords(&self, chords: Vec<Chord>);
fn set_color_scheme(&self, scheme: ColorScheme);                         // Auto, Light, Dark
fn runs_with_other(&self, choices: EngineChoices) -> bool;               // status.stale
```

**Versions.** `webview2-com` and `webview2-com-sys` are 0.39.1 in `Cargo.lock` (SDK newer than 1.0.3650.58), so `ICoreWebView2_28::Find`, `ICoreWebView2Environment15::CreateFindOptions`, `ICoreWebView2Find`, `FindStartCompletedHandler`, `FindMatchCountChangedEventHandler`, `FindActiveMatchIndexChangedEventHandler`, `ZoomFactorChangedEventHandler`, `ContextMenuRequestedEventHandler`, `CustomItemSelectedEventHandler`, `ContentLoadingEventHandler` exist. The API is in SDK 1.0.3405.78 and later (runtime 139+); the machine's runtime was 158. A failed cast returns `EngineError::Unsupported` for that call; it never fails the tab (these are not guards).

- `windows/find.rs`: options per start: `SetFindTerm` (text cut to 256 chars, no control characters), `SetIsCaseSensitive(false)`, `SetShouldHighlightAllMatches(true)`, `SetShouldMatchWord(false)`, `SetSuppressDefaultFindDialog(true)`. `Start` with a new term begins at the first match by itself; the same term again must be `FindNext`/`FindPrevious`; an empty text is `Stop`. `MatchCount` and `ActiveMatchIndex` (1-based, −1 = none) are read in the completion handler and in both change events and reported as `Find {active.max(0), count}`. The options come from the tab's environment (`Slot.env` of its identity, cast to `ICoreWebView2Environment15`). The `ICoreWebView2Find` object and its two event registrations are made once per tab on first use. `NavigationStarting` of a new document calls `Stop` and reports `0, 0`. PDFs and other documents silently find nothing (documented).
- **Zoom** (`tab.rs`, new `zoom.rs` with `ZoomBook`): `controller.SetZoomFactor(percent / 100)`. A host-set factor applies across navigations and raises no event, so on `ContentLoading` of another origin the engine sets that origin's factor from the book (default 100). `add_ZoomFactorChanged` (Ctrl+wheel, pinch): read the factor, store it for the origin and set it from the host so it survives the next navigation. `IsZoomControlEnabled` stays on. Book: per identity and `SiteOrigin`, at most 500, only values other than 100; for kept identities in `zoom.json` beside `sites.json` with the same write rule (`.part` + rename) and lifetime.
- **Holes** (`com.rs`): `CreateRectRgn`, `CreateRoundRectRgn(x, y, x+w+1, y+h+1, 2r, 2r)`, `CombineRgn(RGN_DIFF)`, `SetWindowRgn(hwnd, Some(rgn), true)`; on success the system owns the region, on failure it is deleted; no holes → `SetWindowRgn(hwnd, None, true)`. Applied to the active tab's host only, after `place_window`. `NULL_BRUSH` for the host class, `WM_ERASEBKGND` answered.
- **Ready:** first `ContentLoading` (or `NavigationCompleted`) sets `TabInfo.ready`.
- **Focus:** `add_LostFocus` → `Blurred`.
- **Tray:** `BrowserState::window_hidden(hidden: bool)`, called by `hide_main` and `show_main` of the tray (`agents-inbox.md` 6.5): controllers are off while the window is minimized or hidden (`engine.window_minimized(minimized || hidden)`, both flags kept in `BrowserState`). Coming back places the active tab again.
- **Permissions:** `PERMISSION_KIND_NOTIFICATIONS` → `Refused::Notification`; OTHER_SENSORS, FILE_READ_WRITE, LOCAL_FONTS, MIDI_SYSTEM_EXCLUSIVE_MESSAGES, WINDOW_MANAGEMENT, AUTOPLAY → the new kinds; unknown → `Permission`.
- **Context menu:** `SetAreDefaultContextMenusEnabled(true)` plus `ICoreWebView2_11::add_ContextMenuRequested`: walk `MenuItems` backwards, remove every item whose `Name` is not on the list of §2.15 and separators left at an edge or doubled; on `ContextMenuTarget.LinkUri` (http/https, policy allows `Page`) insert a custom command from `ICoreWebView2Environment9::CreateContextMenuItem`; its `CustomItemSelected` opens a tab of the same identity (opener set, as a popup does). A source test pins the list.
- **SmartScreen at run time:** off applies at once to open tabs (`SetIsReputationCheckingRequired(false)` on each; documented to apply on the next navigation); on applies to environments started later (the start argument `--disable-features=msSmartScreenProtection` cannot be undone) → `stale`.
- `windows/listen.rs`: `pub fn listeners() -> EngineResult<Vec<Listener { port: u16, pid: u32 }>>`: `GetExtendedTcpTable(TCP_TABLE_OWNER_PID_LISTENER)` for `AF_INET` and `AF_INET6` (retry on 122 up to 4 times), local address loopback or unspecified only, port = low word in network order, duplicates joined. `pub fn process_facts(pid) -> Option<ProcessFacts { started: u64, image: PathBuf, command_line: String }>` with `PROCESS_QUERY_LIMITED_INFORMATION` only (`GetProcessTimes`, `QueryFullProcessImageNameW`, `ProcessCommandLineInformation`, the call `process.rs` already makes). No `PROCESS_VM_READ`, no PEB reads. Other platforms: `Unsupported`. New `windows` features: `Win32_NetworkManagement_IpHelper`, `Win32_Networking_WinSock`.

`policy.rs`: `SearchEngine { Ask, DuckDuckGo, Google, Bing }` (serde `ask|duckduckgo|google|bing`) with `template()`; `input_kind(text) -> Empty | Address | Search | Invalid`; `parse_input(text, engine.template())`. A `tests` case proves every template passes `check_search`.

### 6.4 Desktop commands

| Command | Arguments → result | Errors | Notes |
|---|---|---|---|
| `browser_status` | → `BrowserStatus` | | + `legacy`, `stale`; `identities` = Git profiles + Private |
| `browser_open` | `identity, address?` → `TabInfo` | `gitProfileGone`, `blocked…`, guard codes | unchanged shape |
| `browser_place` | `rect?, active?, holes: PaneHole[]` → `()` | `noTab` | `PaneHole {x,y,width,height,radius}` CSS px; > 8 or not finite: dropped |
| `browser_find` | `tab, request` → `()` | `noTab`, `browserUnsupported` | no click |
| `browser_zoom` | `tab, percent: u16` → `u16` | `noTab` | returns the applied value |
| `browser_local_servers` | → `LocalServer { port, project }[]` | `browserUnsupported` | §6.5 |
| `browser_check` | `address` → `()` | `blocked…` | policy only; nothing opens |
| `browser_set_chords` | `chords: Chord[]` → `()` | `invalidValue` | SH-1 builds it with the keymap and the refusal below (`shell.md` 6.4 says the same); at most 64 |
| `browser_set_theme` | `scheme` (auto, light, dark) → `()` | | |
| `browser_set_settings`* | `BrowserSettings { smartScreen, componentUpdates, search }` | | |
| `browser_set_prefs`* | `identity, { keepData }` | `gitProfileGone` | |
| `browser_legacy_move`*, `browser_legacy_delete`* | `account, profile` / `account` | `noLegacy`, `identityHasData`, `browserFolderInUse`, `browserNotCleared` | |
| removed | `browser_delete_identity` | | |

All in `ipc.rs` and `acl_commands.rs` in the same order; `bindings.ts` regenerates in a debug run. Click list becomes: `browser_answer`, `browser_clear_data`, `browser_legacy_delete`, `browser_legacy_move`, `browser_local_web`, `browser_set_prefs`, `browser_set_settings`, `browser_site_forget`.

`app_chords()` (the start value) gains Ctrl+N and Ctrl+J (SH-1) and, for the pane, Ctrl+F, F3, Shift+F3, Ctrl+`=`/`-`/`0` and the numeric twins (BR-2); the pane's own chords stay in whatever `browser_set_chords` sets. `the_kept_chords_cover_the_ui_shortcuts` stays the guard. **Never in the list, in no modifier:** Enter, Backspace, Escape, Delete, Space, Period, and nothing without Ctrl, Alt or an F key. They send, stop or answer a card in the chat (Ctrl+Enter is Allow once), and a key pressed in a page must reach the page, not a permission card beside it. `browser_set_chords` refuses a list with one of them and a test pins it; `chordEvent` needs neither Period nor Backspace. `events.rs`: `Find` joins per tab like `Tab`; `Blurred` like `Focused`.

### 6.5 Local servers (`browser/servers.rs`)

```rust
pub struct Owned { pub pids: BTreeSet<u32>, pub project: Option<ProjectId> }
pub fn attribute(listeners: &[Listener], owned: &[Owned], facts: &dyn Fn(u32) -> Option<ProcessFacts>,
    folders: &[(ProjectId, PathBuf)], skip_ports: &BTreeSet<u16>, skip_pids: &BTreeSet<u32>) -> Vec<LocalServer>;
```

1. **Own processes.** `Job::pids()` (new in `monolith-pty/win.rs`: `QueryInformationJobObject(JobObjectBasicProcessIdList)`, retry on `ERROR_MORE_DATA`, cap 4096; a nested job's list includes its children), exposed as `PipeChild::process_ids`, `PtySession::process_ids`, `ChatSession::process_ids` (without the CLI's own pid) and `Shell::process_ids`. Chat → its `project_id`; shell → the project whose folder (or worktree) contains its start folder.
2. **Other same-user processes.** The image path, or any command-line token, lies inside a project folder or one of its worktrees (longest match; compared through the store's `path_key`, never `cfg!(windows)`). Processes that cannot be opened with limited rights are skipped.
3. **Skipped:** Monolith's pid and its browser processes, the app's ports (bridge, dev server and next), ports below 1024 except 80, the list 2375 2376 3306 5432 6379 9092 9229-9239 11211 24678 27017 1433 5672, and whatever was attributed to no project.
4. Sorted: project in view first, then project order, then port; at most 8. Process facts are cached by (pid, start time).

Nothing is connected to, no name or path of a process crosses IPC, nothing is logged but counts. The same `process_ids` later give W5-01 its `own_ports`.

### 6.6 Tests

Test files: `crates/monolith-browser/src/*` (unit), `src/windows/live.rs`, `src-tauri/src/browser/tests.rs`, `src-tauri/src/browser/servers.rs`, `crates/monolith-pty` (job pids with a real child tree), `lib/browser/{model,store,pane,address,servers}.test.ts`, `lib/overlays.test.ts`.

- Unit: identity folders and back, legacy names never parse as identities, prefs read old JSON; sweep deletes `clean` and unkept `acct-*`, keeps kept ones, database missing → untouched; legacy move and its refusals; `SearchEngine` migration; `input_kind` fixture (shared with TS); `attribute` (own job wins, folder match, longest path, skips, sort, cap); region arithmetic (outward rounding, clip to the rectangle); chord validation.
- Live: `find_counts_and_moves` (a page with 12 matches, next, previous, wrap, stop on navigation, no dialog of the engine), `zoom_is_per_site_and_survives_navigation`, `holes_clip_the_pane` (`GetWindowRgn` is complex, `WindowFromPoint` inside the hole is not the pane's; pixel check only with an interactive desktop), `the_context_menu_is_filtered`, `the_window_shows_when_the_page_paints`, `listeners_are_found` (own `TcpListener` in a child process of a job).
- Desktop: identities from profiles, `retire`, click list, ACL order, chords, settings migration, `browser_check`.
- TS: address state (rows, highlight, Enter rules, Esc), identity choice order, strips mapping Remember to four answers, 500 ms, pane modes (hole, picture, 150 ms cap, no suspend while covered), registry without a body observer, split keys, page state words for every code, C5 scans (`PageState`, strips, `IdentityMenu` offers no account), link dialog variants.

---

## 7. Shared files and order

| File | Also touched by | What this area needs |
|---|---|---|
| `lib/overlays.svelte.ts`, `pane.svelte.ts` selectors | design system (DS-3) | DS-3 writes the registry and adds its `data-overlay` values to the old selectors; BR-3 moves the pane to the registry and drops the selectors |
| `components/ui/**` | design system (DS-2, DS-3) | the primitives of §5.1; asked: `PickList` without a first highlight, `QuestionStrip` with a hairline progress (saving), `Dialog aside` |
| `layout/strip.ts`, `stores/layout.svelte.ts`, `components/shell/{registry.ts,CenterArea,TabStrip,HeaderBar,AppShell}` (they replace `layout/tabs.ts` and `components/layout/*`) | shell (SH-1, SH-2) | `layout.split`, `setSplit`, `strip.showChat(…, { stay })` (B8), `TABS.browser`, the two columns with the numbers of `browser/split.ts`, `onRemoved` keeps working |
| `stores/keymap.svelte.ts`, `keys/*`, `terminal/keys.ts`, `stores/window.svelte.ts` | shell, settings (Keyboard page) | `match(e, {chat})` with `pageKeys`; `engineChords()` without the `chat` group (§2.12); `win.focused` (§2.0 rule 6) |
| `components/shell/Notices.svelte` | shell | `NoticeCard` registers as `notice`; `data-notices` stays until BR-3 |
| `BrowserState::window_hidden` | agents (AI-4) | provided by BR-2, called by the tray code |
| `stores/index.ts` | all | `BrowserDeps` |
| `stores/ui.svelte.ts`, `components/settings/sections.ts`, `lib/settings/index.ts` (`SETTINGS_INDEX`) | settings (AS-1) | one line for section `browser`, its rows for Search; `ui.openSettings('gitProfiles')` |
| `monolith-core/src/ids.rs` `GitProfileId`, the profile store `gitProfiles` (Rust + TS), `GitProfileMark` | Git profiles (GP-1, GP-3) | takes the list, `profileOfProject`, `profileOfHost`, the mark; gives `BrowserProfiles`, `retire`, `tabs_of` |
| `browser.open(url, { identity })` | git (pull requests) | provided by BR-3; until then git uses the link dialog |
| Chat header | chat | `beside` hides the panel buttons |
| Files tree, `+` menu File | files, shell | `browser.openFile` |
| `ipc.rs`, `ipc/acl_commands.rs`, `bindings.ts`, `lib.rs`, root `Cargo.toml`/`Cargo.lock`, `monolith-core/ids.rs`, `monolith-pty/{win,process,lib}.rs`, `adapter-claude/structured/mod.rs`, `shells/mod.rs`, `notifications.rs` | every Rust area | keep lists in command order; regenerate bindings after merge |
| `i18n/en/{browser,app}.ts`, `dev/mocks/{areas,browser,reference}.ts`, `scripts/ui/browser.mjs` | all | keys under `browser.` only; `link.*` strings in `app.ts` move here |

Agreed with the neighbour specs (the same there):

| With | Point |
|---|---|
| `shell.md` 2.3, 2.13, 5.2, 5.6 | Split: 760 px of the content column, its two tooltips, `besideState`, `chatWidth`, `{ stay }`; store and columns SH-1 and SH-2, rule and behaviour BR-4 |
| `shell.md` 2.14, 6.4 | A page hands over app-wide chords, never the chat's: Ctrl+Enter in a page beside a chat would press Allow once. SH-1 builds `set_chords`, the command and the refusal; BR-2 the pane's own keys |
| `design-system.md` 5.7, `shell.md` 7.1 | Overlays only through the registry, kinds `menu popover notice dialog sheet tooltip`; no shadow and no motion over a live page (`html[data-pane-live]`); `engineFocused` in `stores/window.svelte.ts` |
| `design-system.md` 2.10 | List radius 8 (10 in the pictures), page loading spinner 22, the strip primitive and its role |
| `agents-inbox.md` 6.5 | The tray calls `window_hidden` |
| `git-profiles.md` P9, 2.6, 6.2, 6.15 | Wire type, migration and folders as here; the list in position order, `profileOfProject`, `profileOfHost`, `retire` there |
| `git.md` 6.13, 7 | Pull requests open through `browser.open(url, { identity })` as the repository's profile. Its own sketch of `GitProfile` (id `system`) and the one of `git-profiles.md` differ; this area needs only ids and labels |

Order: DS-1 → DS-2 and DS-3 (primitives, registry) and SH-1 (its `SharedChords` change touches `engine.rs`, `windows/tab.rs`, `browser/mod.rs`) → BR-1 (may start right after DS-1) → BR-2 (both touch `engine.rs`, `windows/mod.rs`, `browser/mod.rs`, `tests.rs`, so not in parallel) → BR-3 (can start on mocks after BR-1; needs SH-2 for its place) → BR-4 (needs AS-1). If GP-1 is late, BR-1 ships with `NoProfiles` and everything but the profile rows works.

---

## 8. Work packages

**BR-1 Identities by Git profile (M, Rust).** §6.1, §6.2, removal of DNT, questions, favicons, custom search and delete identity on both sides, ADR and doc edits, types and store rename in TS with today's look. Files: `crates/monolith-browser/src/{identity,data,engine,sites,approvals,guard,policy}.rs`, `windows/{args,mod,tab,ask,live}.rs`, `src-tauri/src/browser/*`, `ids.rs`, `ipc*`, TS `browser/*`, `TabStrip`, `LinkDialog`, mocks. Accept: two Git profiles have separate cookies (live); an old unkept folder and `clean` are gone after a start, a kept one is listed and moves with its cookies (live cookie readable after the move); `acct-` never opens; removing a profile removes its folder; all source scans pass; gate green.

**BR-2 Engine functions (L, Rust).** Spike row 5.14, holes, picture fallback data, find, zoom, ready, blurred, permission kinds, context menu, the pane's chords, theme, listeners and `browser_local_servers`, `browser_check`; `window_hidden`, port and mocks. The chord command and its refusal are SH-1's; BR-2 adds the pane's own chords. Accept: the live tests of §6.6; with a dev server started from a Monolith terminal the port is listed under its project within 2 s and gone within 2 s of its end; no request reaches it before the click (server log); `windows` calls only in allowlisted files. Depends: BR-1, SH-1.

**BR-3 The pane's face (L).** §2.0-2.8, 2.12-2.15 in Svelte, registry use, old components deleted, i18n, mocks, `browser.open` for other areas, snapshots for every screen id in both themes. Accept: measured in the mocks: bar 46, field 32, strip 48, popovers 330/230/250, rows 36/38/40; pictures beside the reference; the address, menus and strips fully keyboard driven; with the real engine: open More, press `+` and see the page grow while the menu is open; a click in the page closes it; Settings open 2 min over a playing page and the page goes on when it closes (no suspend); no "yes" in 500 ms; nothing under 12 px. Depends: DS-3, SH-2, BR-1; real engine parts BR-2.

**BR-4 Beside the chat, settings, link dialog, focus (M, small Rust).** §2.9-2.11, `win.focused` and the core's focus check, old identities card, removal of leftovers, docs (`browser.md`, `STATUS.md`). Accept: split survives a restart; typing in the chat never triggers a pane key and Ctrl+F in the chat is not the page's; with a permission card open in the chat, Ctrl+Enter, Ctrl+Backspace, Ctrl+Period and Esc pressed in the page change nothing in the chat; a card that opens in the chat beside a focused page raises no Windows notification and the title bar does not dim; a link to a vendor host offers only the system browser; the settings page works against real data. Depends: SH-2, AS-1 (settings window), BR-3.

---

## 9. Bugs and risks

| # | Where | What | Fix in |
|---|---|---|---|
| 1 | `pane.svelte.ts:178,194` → `store.svelte.ts:470` → `windows/mod.rs:955` | A page frozen under an overlay counts as hidden: 60 s after Settings opens, the visible page is suspended (timers, sockets and HMR of a dev server stop) | BR-3 |
| 2 | `pane.svelte.ts:172-178`, `windows/mod.rs:85,1009` | The overlay stays invisible under the engine until the picture comes, up to the 5 s deadline (page not painted, suspended) | BR-3 |
| 3 | `pane.svelte.ts:177-178` | The window is hidden before the `<img>` has decoded: a flash of the slot | BR-3 |
| 4 | `pane.svelte.ts:160` | Resizing under a dialog leaves the old picture stretched (`object-fill`), no new place until it closes | BR-3 (`refresh`) |
| 5 | `pane.svelte.ts:118` | `MutationObserver` on the whole body runs `querySelectorAll` + layout on every frame of a streaming chat; with the chat beside the page this is permanent | BR-3 |
| 6 | `store.svelte.ts:402-434` | `focused` events are dropped; a menu that does not touch the page (chat column in the split) stays open after a click in the page | BR-3 |
| 7 | `stores/window.svelte.ts:16-20,48`, `TitleBar.svelte:30`, `stores/index.ts:56` | When the page has the focus the DOM blurs and Tauri synthesises `Focused(false)` (`tauri-runtime-wry` `add_LostFocus`), so the app thinks it is in the background: the title bar dims and Windows notifications are asked for. The core's own check (`notifications.rs:322`, tao's flag of the top-level HWND) should become `GetForegroundWindow`; verify, not measured here | BR-4 |
| 8 | `BrowserTabView.svelte:39,57` | Pane keys are a `svelte:window` listener: beside a chat, F5, Ctrl+T, Ctrl+L, Alt+arrows typed in the composer would act on the page | BR-3 |
| 9 | `windows/ask.rs:214,220` | Every refused permission is reported as "Permission", so `webi`'s "Notifications" cannot be shown | BR-2 |
| 10 | `windows/tab.rs:46` | No context menu at all: no mouse copy, paste, open in new tab | BR-2 |
| 11 | `windows/com.rs:76` | White class brush: a white flash in the black theme whenever a tab's window first shows | BR-2 |
| 12 | `LinkDialog.svelte:95-106` | "Open in Monolith" is offered for vendor hosts and managed-blocked hosts and ends in a refusal | BR-4 (`browser_check`) |
| 13 | `model.ts:164-191`, `store.svelte.ts:243` | `fileGone` is not in `ERRORS`: the sentence "This file is no longer there." is never shown | BR-3 |
| 14 | `browser/mod.rs:95-103` | Kept chords lack Ctrl+F, zoom keys, F3 and the new Ctrl+N, Ctrl+J | BR-2 |
| 15 | `layout/tabs.ts:65-67` | The id of a file tab folds the folder's case but not the path's: `docs/X.html` and `docs/x.html` are two tabs on Windows | shell (`strip.ts`, `pathKey()`) |
| 16 | risk | If the kept chords ever contain a chat key, a key meant for the page sends, stops or answers a card beside it | SH-1 refuses and filters them, BR-4 checks it end to end |
| 17 | risk | Region clipping of the engine's DirectComposition content is documented, not measured on this machine; the picture is the fallback | BR-2 spike |
| 18 | risk | A listener owned by an MCP server of a chat looks like a dev server; no probe can tell. Accepted, at most 8 rows | BR-2 |
| 19 | risk | Docker and WSL servers are owned by relays (`com.docker.backend`, `wslrelay`) and cannot be attributed; they are not listed | BR-2 |
| 20 | risk | Cookies of `localhost` are shared by all ports of one profile, as in any browser | none |
| 21 | risk | `ICoreWebView2Find` finds nothing in PDFs | none |
| 22 | risk | Moving a kept folder keeps the DPAPI key in `Local State` and the runtime's profile name, so `profile_name()` must stay `account` | BR-1 test |
| 23 | risk | Each identity is one process tree (about 160 MB private); Git profiles and Private together can run several | unchanged |

Audit list of the reference, this area: no row names the browser; "The active tab is invisible in the light theme" (`TabStrip.svelte:204`, white at 6.5 %, browser tabs included) is confirmed in the code and belongs to the shell.
