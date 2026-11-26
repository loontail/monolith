# BR-3: the browser pane's face (report)

Date: 2026-11-25. Branch `task/br-3` from `main` b79d66a, with `task/ds-3`, `task/sh-2`, `task/br-2` and `task/bp-1` merged (plan: br-3 after bp-1), then `main` 838fa2d (DS-3, BP-1 and GP-1 landed) and the later tips of `task/br-2` (8c7befa) and `task/sh-2` (f4652fd). Spec: [redesign/browser.md](../design/redesign/browser.md) 0.1, 2.0-2.8, 2.12-2.15, 5, package BR-3.

## Built

- **Pane on the registry** (`lib/browser/pane.svelte.ts`): reads only `overlays`; menus, popovers and notices are holes in a live page (`html[data-pane-live]`: no shadow, no motion), a dialog or the settings window a picture that is decoded and drawn before the window goes, at most 150 ms after it is asked for; a covered tab counts as shown (never suspended); a new size takes a new picture; the window's `blur` and a page's `focused` close menus and popovers. Without `cutouts` every menu freezes it and a notice takes its rows. BR-2's rule kept: a page that has not arrived is hidden under a dialog. The old dialog, menu and popover wrappers and `Notices` register themselves; the Settings window of AS-1 is the design system's `Window` (a `sheet`).
- **Bar** 46 px (`BrowserBar`), **address** (`AddressField`, `address.svelte.ts`: rows, Enter and Esc; `servers.svelte.ts`: the projects' servers every 2 s while a blank tab is on screen), **site popover** (`SitePopover`: connection, allowed and blocked rules with Forget, what was refused, a file's web), **identity menu** of the browser profiles (`IdentityMenu`, 0.1), **More** with the zoom stepper (`MoreMenu`), **strips** over `QuestionStrip`/`Strip` (`AskStrip`, `DownloadStrip`, `NoteStrip`; Remember maps to the four answers, a yes after 500 ms and only from the user), **page states** (`PageState`, every code, "The browser did not answer"), the beside-the-chat button (its rule and states; the split's behaviour is BR-4).
- **Store:** rules per identity, focus to the page once it is there after going from the address, `pageFocused`, three downloads newest first, words that wait go into the address field, the address a page was refused for, `statusFailed`, `takeFocus`/`focusPage`.
- **Keys (2.12):** beside a chat the pane's keys are the page's and its own column's only (`paneHasKeys`, in the view and in `AppShell`); every Esc of the view stays in it; Esc in the view stops a loading page.
- **Removed:** `BrowserStrips`, `IdentityChip`, `LocalWebChip`, the old bar, the body observer and selector lists, the old words (`browser.state/start/search/local/blocked/load.*` and more; every remaining key is used). i18n per 5.4.
- **Mocks and scenes:** the reference world's pages (Sessions, the tracker issue, the report, a localhost that does not answer), a flag per question; `ref:` parts of web0 webq web webs webi webp webm weba webd webx weby webl webn webe in both themes with their sizes; `browser-find/keys/holes/flat/web-on/saving/guard/narrow-split/prompt/leave/vendor/unread`, BP-1's profile scenes kept.
- Docs: `docs/design/browser.md` (Placing, UI), ADR 0023, ADR 0003 T44.

## Checked

| What | Result |
|---|---|
| `check.ps1 -Fast` after the last merges | 8 passed, 0 failed |
| `cargo test -p monolith-desktop`, `-p monolith-browser` | 473, 112 pass (under parallel load a git launcher test and two live tests failed once each, and passed alone) |
| `pnpm -C apps/desktop test`; `node --test scripts/*.test.mjs` | 2132 + 92 (earlier runs: two tests timed out once under load, pass alone); 72 pass |
| `ref:web*` and `ref-light:web*` (30 scenes), browser scenes, shell `tabs-gap`, `beside*` | all pass their sizes (bar 46, field 32, strip 48, popovers 330/230/250, rows 36/38/40); pictures looked at beside the reference, both themes |
| Real app, real engine (fake-claude, `Monolith-dev\br-3`, port 1510, no CDP; UI Automation, PrintWindow) | a loopback page; More open, Larger twice: the page at 125 % while the menu stays (a hole); a click in the page closed it; Settings 2 min over a page that counts seconds: a dimmed picture under it, and after closing 563 ticks for 563 s (never suspended); Find by the menu ("1 of 1"), Ctrl+F from the bar and in the page, Esc, Ctrl+L, Ctrl+= |

Found by the live run and fixed: the settings window (bits-ui's own scrim) was not in the registry, so the page covered it. Found by the merges and fixed: BR-2's servers test lacked GP-1's `tool_env`; SH-2's problems test did not type-check (two components without runes).

## Deviations

1. Profiles are filled circles with one letter (0.1, R27), not the pictures' rings; the identity menu ends with "Manage profiles".
2. The identity chip is the design system's strip button: padding 8, not 9.
3. The site popover's group labels are its own (13 px, 14/6 above and below) instead of `CardList` heads, to keep 330 × 185 of `webi`.
4. In a file's popover the requests it wants are listed only under "Wants to load from", not again under "Blocked" (as drawn).
5. Words entered elsewhere (a link, `browser.open`) wait in the address field with the "Search with" list; the old question strip is gone.
6. Sizes are said without a decimal that says nothing ("18 MB").
7. "The browser did not answer" shows on a blank tab whose status could not be read.
8. Old floating wrappers got a registry attachment (shared files of DS) so that nothing is under a live page until their areas redraw them. The old settings dialog had one too, until AS-1 replaced it.

## Not verified

- Shift+F10 and the page's own context menu, a real keyboard (keys were injected), several monitors, a runtime without holes (`browser-flat` covers it in the mocks).
- The split's behaviour and keys beyond the button and 2.12's rule (BR-4); the link dialog's variant from More (BR-4).
- A screen reader.

## After the dependencies landed

2026-11-26: `main` 3281562 merged (BR-2, AS-1, GT-1b and SH-2 landed, R29). Conflicts, each resolved for both sides:

- `SettingsDialog.svelte`: deleted, as on `main`. AS-1's `SettingsWindow` is the design system's `Window`, which registers as a `sheet`, so the page under it is a picture as under the old dialog (`pane.dom.test.ts` opens that `Window`).
- `AppShell.svelte`: the pane's keys beside a chat (`paneHasKeys`) next to `main`'s imports.
- `stores/index.ts`: the `PaneController` with `cutouts`, beside AS-1's link to the pane that closes Settings first.
- `problems.dom.test.ts`: `main`'s (AS-1's `AboutPage`); it types the two components as this branch did.
- `ui-debt.json`: `main`'s list without the five browser components this package rewrote or deleted (185).
- `scripts/ui/browser.mjs`: `browser-narrow` stays removed (5.5: `browser-narrow-split` replaces it).

Nothing of this package waited for them: "Manage profiles" opens AS-1's window at Settings › Browser (hosted there until BR-4 gives the profiles their section) with the profiles in view; the scene `browser-manage` checks that the window has the focus. The branch changes no Rust, so `bindings.ts` is `main`'s.

| What | Result |
|---|---|
| `check.ps1 -Fast`; `node --test scripts/*.test.mjs` | 8 passed, 0 failed; 79 pass |
| `pnpm -C apps/desktop test` | 2191 + 92 pass (`dev/mocks/scenes.test.ts` timed out once at 30 s while Vite optimised beside it; alone 1.6 s) |
| `ref:web*`, `ref-light:web*` (30), `browser-*` (32), `tabs-gap`, `beside`, `beside-narrow`, `design:layer-webm` in both themes, over the mocks | all pass their sizes and checks; looked at beside the reference |

Seen and not this package's: in the reference world the finished chat (`open:done`) has no green mark in the strip and the side bar of the browser screens, where the pictures have one; `unseen:done` does not bring it either (the shell's mock world).

The live check with the real engine was not repeated: the pane's code did not change in the merge, and the Settings window reaches it through the same `sheet` the DOM test opens.

Not taken up: BR-2's note that a page opened at once after its profile's browser stopped can fail under load with `0x800700AA` (ERROR_BUSY, which `creation_error` does not map). It is the engine's start in `monolith-browser` (Rust), outside this package's face; it stays a follow-up.

## After the review

2026-11-26. Sixteen findings, each checked against the code (and the reference where it is visual, over the mocks with Playwright); all confirmed and fixed, none rejected. `main` 05d46fc (AS-4) was merged first, `main` 283e8da (GP-2, CT-3) before the checks below.

- **Site popover and the address field** (major): `Popover.Content` gets `keep`, what a press does not close it from (by default the anchor of a popover that leaves the focus where it is: the address list's field). A popover that only hangs from its anchor closes on a press in it, which bits-ui would ignore, and the focus goes to what was pressed where that takes it (`focusPressed`; the trap held it while the press closed the popover). The site's marks and the file's chip are the site popover's `keep`, so the one that opened it closes it. Ctrl+L closes a menu or popover that holds the focus first. `overlays.dom.test.ts` covers the field, the opener and a press on nothing.
- **Tooltips over a live page**: a refused row's reason and Forget open upwards, inside the popover's hole; the design system's `Strip` opens its close button's tooltip upwards for every strip (it always sits under a header).
- **Old menus and popovers in the registry**: the roots of `dropdown-menu/` and `popover/` hand their content a close (`ui/old-close.ts`), which the content gives to `overlay()`; `closeFloating` closes the chat header's menu, the account chip and the option chips beside a page (fixture `OldFloating.svelte`).
- **Keys after a go**: the page takes them once it is there only while nothing in the app has them (`#focusPage`).
- **What was typed**: an empty Enter, an address that opens beside a file and the address the page is at (its load ends without moving: `#stays`) put the page's address back; a refused address stays with its note. A page that moves no longer takes from the field what is being typed in it (`AddressState.editing`, which the field keeps and clears when its view goes).
- **Esc**: it stops a loading page only from its own view, or while nothing has the focus, as after a go (`escInView`).
- **State "none"**: the popover names only the site, without a connection line; `about:blank`'s origin "null" is none (the popover failed on `new URL('null')`, found with its test).
- **`dropQuestion`** is deleted with its test steps (`git grep dropQuestion` is empty).
- **`browser.error.profileGone`, `profileLast`** have no full stop; a test keeps every `browser.error.*` so but the two sentences that say what happens next and the lines under a profile's name field.
- **The site's mark** stands only while the field shows the page's own address; beside typed or refused words the field has the search mark.
- **Rows of the site popover**: `ItemRow size="popover"` (38, padding 0 12, 13 px, a 15 px icon column), the Forget button 6 px into the row's end, as `.wsr` draws it: labels at x 440 as in `webi`.
- **Icons**: `arrow-down-to-line` for downloads and saving, `laptop-minimal` for this computer and the servers' rows (design-system.md 2.9, which owns the icons, over browser.md's names).
- **Identity menu**: Private's eye in a 22 px column (its name 2 px before the profiles', as drawn), "Manage profiles" in the profiles' 24 px column (its words start with their names, row 40).
- **Open triggers**: `Button` and `IconButton` get `steady`; More keeps only the text colour while open, the identity chip its look at rest.
- **Sizes**: GB from 1024 MB on, in the "x of y" form too.
- **Popover head**: the warning of `http` and `certificate` is in the attention tone.

Deviations: (1) the design system gained `keep` on `Popover.Content`, `steady` on `Button`/`IconButton`, `size="popover"` on `ItemRow`, and its `Strip`'s close tooltip opens upwards; design-system.md says so. (2) browser.md names `download` and `laptop`; the pictures and design-system.md 2.9 use `save`→`arrow-down-to-line` and `laptop-minimal`, which the pane follows.

The fixes were committed in pieces of one change each. A staging script with zero-context patches put four lines of c08d8c7 and 3db574b in the wrong place (`keep` after the end of `PopoverContentProps`, so those two commits do not type-check; `keep={opener}` and the Forget's `tip` on the wrong elements; the toggle between a comment and its declaration). 74a1127 and 714250b put them where they belong; history was not rewritten. Only the branch's tip was checked as a whole.

| What (after the review) | Result |
|---|---|
| `check.ps1 -Fast` (after `main` 283e8da) | 8 passed, 0 failed, 0 skipped |
| `node --test scripts/*.test.mjs` | 79 passed |
| `pnpm -C apps/desktop exec vitest run` | 2331 passed (once, under load, AS-4's `pages.dom.test.ts` "Install asks first" timed out at 6.3 s; alone 3.0 s, and the next full run passed) |
| probes over Vite (port 1600) with Playwright | the address takes a press and Ctrl+L with the site popover open; a mark closes what it opened; the reason's tooltip lies inside the popover (x 433-669 in 386-716); rows 38, padding 12, 13 px, labels at 440; identity labels at 1221, Private 1219; More and the chip without a ground while open; a file's field shows its path after an address opened beside it |
| `ref:web*` (15) and `ref-light:web*`, `browser-*` scenes over Vite | all ran, no size failed; webi, webp, webd looked at beside the reference |

No Rust changed in this round.
