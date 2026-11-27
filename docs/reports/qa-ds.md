# QA-DS: design system and accessibility (report)

Date: 2026-11-27. Branch `task/qa-ds` from `main` a9426121 (unchanged since; no dependencies). Acceptance: [quality.md](../design/redesign/quality.md) 1 and the row qa-ds; design: [design-system.md](../design/redesign/design-system.md).

## What was checked

- **Gallery**, all 53 `design:*` scenes with `--a11y`: sizes, keys, names, focus, 24 px targets, Small and Large, 125 % and 200 %, reduced motion, forced colours (Windows light and dark), more contrast, every layer in both themes, 400 diff rows (15.2 ms open, 11.2 ms scroll). All pass.
- **Every reference screen** (`ref:*`, `ref-light:*`, 136) with `--a11y` and `--contrast`: no serious or critical axe finding, no text under 4.5:1, nothing under 12 px. axe's moderate and minor rules on four main screens.
- **The whole app**, with the runner's new options: all 68 screens under reduced motion (nothing moves); all 68 under forced colours, Black under Windows dark and Fog under Windows light, looked at; 10 screens on a 200 % display (sizes hold, edges crisp); 18 screens at Small and Large, in 900 x 560 and 1920 x 1080 windows: no overflow, clipping or overlap beyond what shell.md 2.13 draws (the right panel floats under 1100 px).
- **Live**, Tauri dev app with fake-claude (`MONOLITH_HOME=…\Monolith-dev\qa-ds`, Vite 1590, CDP 9309), on this machine's 150 % display: Fog and Large apply at once and after a restart, back to Black and Normal; forced colours (both) and reduced motion emulated in WebView2; home and Settings with `--a11y --contrast --focus`: nothing found; no console errors, no ERROR line in the app's log.
- **Gate**: `check.ps1 -Fast` 8 passed; `pnpm -C apps/desktop test` 3,099 tests in 256 files and the viewers' 93; `node --test scripts/*.test.mjs` 76. No Rust changed.
- **Code**: `components/ui`, `styles/`, `palette.ts`, `theme.svelte.ts`, `overlays.svelte.ts`, `gate.svelte.ts`, the lint rules, `rules.test.ts`, the shell's centre. The DS-4 locks hold: no raw control, lucide, bits-ui or `title=` outside `ui` (lint and `rules.test.ts` green; nothing found by hand: no `svelte:element` control, no hand-made overlay).

## What was fixed

1. **Control edges at 3:1** (quality.md 1.2). Field and text area borders, the checkbox's box, the radio's ring and the switch-off track were `line-strong`, 1.5-1.9:1. New token `--edge` (#6b6b6b Black, #6e7882 Fog: 3.1-3.9:1 on every surface a control stands on, the switch's knob on it 3.9:1), C9 in the spec (replaces C8); popover, dialog and card borders keep `line-strong`. Pinned in `palette.test.ts`.
2. **Forced colours**: Appearance's theme pictures were three equal black boxes (`data-picture` keeps its theme's colours); the browser's address showed the field's text and its drawing of it on top of each other; a bare field drew a second box in its strip; three dead selectors removed.
3. **Landmarks**: a tab's view was a region named like the chat in it (axe `landmark-unique`); it is the tab's `tabpanel`.
4. **Lightbox** painted its scrim with a global `.scrim` class in `black`: token `--scrim-picture`; `rules.test.ts` refuses named colours in component styles (fails without the fix).
5. **ResizeHandle** showed keyboard focus as a 1 px `line-strong` line: now 2 px `primary`. It had no test; keys, limits, Home/End, double click and `onend` are tested now.
6. **Gallery**: `ChipToggle`, `TabClose` and `Lightbox` were missing; shown, measured, walked (`design:keys`) and opened as layers (`design:layer-lightbox`, both themes).
7. **Runner**: `ui-snapshot.mjs --media=forced-colors[-light|-dark],reduced-motion,contrast-more` and `--scale=<n>` for any scene; under reduced motion a scene fails while anything moves (`moving()` in `ui-checks.mjs`, used by the gallery scene too).
8. **Spec truth**: C9, `--edge`, `--scrim-picture`, forced colours (graph lanes are `CanvasText` as the Git area draws them; pictures), the focused resize handle, the runner's options, and the options the areas added to the primitives (`Input bare="line"`, `Select width="full"`, `Dialog settleOn` and others).

## Leftovers of this area (program/leftovers.json)

- CH-2, `Input bare` without a focus border: closed by `bare="line"`; now in the spec. CH-2, gallery `Bare` and the address without focus under `--focus`: `design:focus` passes. CH-2, options not in the spec: added (fix 8).
- GP-3, `ProfileRing` 18 px letters at 44 where `sgp` draws 12: rejected, correction C7 (accepted by plan R15).
- BR-4, a focus ring on "Open here" in `ref:webu`: rejected; the dialog focuses its action as specified, and the ring follows the browser's focus-visible rule: the scene opens the dialog without any input; after a click there is no ring (2.8).
- CH-3, chip menus over the tab strip in a short window: rejected; a menu is a floating layer that stays in the window and is at most 60 % of it (2.12); only lists that belong to a field keep to the tab view.
- DS-4 and AI-2, forced colours and 200 % in the running app: done (above). Main scenes with `--a11y`: done.

## Deviations kept

- C9 changes the drawn edges of fields, checkboxes, radios and switches (the pictures draw 1.5-1.9:1); the other QA packages see them brighter than the reference.

## Not verified

- A real screen reader. Windows high contrast itself (only its emulation in Edge and WebView2). 200 % in the running app (WebView2 refused the emulated scale; it ran at the machine's 150 %).
- PDF and 3D previews over real files in Fog (qa-files opens every viewer kind).
