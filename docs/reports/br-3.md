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
