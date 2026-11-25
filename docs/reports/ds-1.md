# DS-1: design tokens, Black and Fog, one type scale (report)

Date: 2026-11-25. Branch `task/ds-1`, from `main` 48c382d, `main` cf29ba1 merged. Spec: [redesign/design-system.md](../design/redesign/design-system.md) 2.2-2.8, 5.1-5.5, 5.9, 5.12, 6. Decision: [ADR 0025](../adr/0025-design-tokens-and-themes.md).

## What is built

- **Settings (Rust):** `ui.textSize` and `ui.codeFont`, whitelisted ids; bindings, store, setters.
- **Styles:** `src/styles/tokens.css` (both themes, three text sizes, more contrast), `theme.css` (closed scales, surfaces, layers, focus, scroll bars, reduced motion, forced colours), `prose.css`, `editor.css`. `data-theme` is the only switch; the `.dark` class is gone.
- **What is applied:** `lib/theme.svelte.ts` (`applyLook`, `look`, `lookNow`, `onLook`, `installedFonts`), `lib/palette.ts` (the copy for xterm.js and the tests, contrast arithmetic), `lib/identity.ts` (account, ring and author colours; stored old colours show as the new ones).
- **Consumers:** terminal (theme, font, size, find, scroll bar with find's marks), editor, compare view, language-server marks, chat highlighter (B17), log colours through `readable()`, JSON and notebook viewers, commit graph (lanes per theme, ref pills, author rings), diffs, PDF and model pages.
- **Codemod** `scripts/codemods/ui-tokens.mjs` over every component, idempotent by class token; the rest by hand. `SessionPill`, the compact Markdown variant, `settings.themeHint` and the old variables are gone.
- **Guards:** ESLint `monolith/ui-tokens` (rule A), `palette`, `theme`, `identity`, `utils` and `rules` tests, `ui-snapshot.mjs`: `--look`, `--out`, `--contrast`, and a failure on text under 12 px.

## How it was checked

| What | Result |
|---|---|
| Every dev-mock scene (354) in Black, Fog, Black Large, Fog Small, headless Edge | nothing under 12 px; text under 4.5:1 only inside xterm (its own minimum contrast), looked at in sheets. Some scenes of the last two runs were blank or timed out while the page reloaded under load; each passed when repeated |
| Geometry, Small and Large against Normal (104 elements) | heights change only where text makes them (inline code, a card's head) |
| The running app (fake-claude), switched live | chat, editor with find, terminal with output and find, Git tab and diff, log, JSON, Markdown, PDF, model and static HTML pages follow theme, size and font; System follows an emulated colour scheme both ways |
| Black in the running app | indentation guides, lint gutter (diagnostics set by hand) and compare gutters readable |
| Forced colours and more contrast, emulated | focus, selected rows, avatars, dots, switches and the radio mark show in both palettes; lines and muted text step up |
| Box drawing, blocks, braille, wide letters in Geist Mono, Cascadia Mono, Consolas | columns stay aligned; upright strokes have small gaps at line height 1.2 except in Cascadia Mono |
| Build | 4,928,042 bytes (4,949,281 before); every class in the sources has CSS |
| Tests | `cargo test -p monolith-desktop` 260, `pnpm -C apps/desktop test` 1136 + 92, `node --test scripts/*.test.mjs` 53; `check.ps1 -Fast` on 12286c1: 8 passed, 0 failed, 0 skipped |

Two faults were found only in the running app and fixed: reading the look inside the effect that builds a terminal threw the terminal away on every change (`lookNow`, rule test), and xterm draws find's current match as its selection, which hid that match's colour.

## Deviations

1. **CLAUDE.md has no lint line:** an agent's message cannot authorise changing it. Proposed: "UI lint `monolith/ui-tokens` allows only the named colours, sizes, radii, layers and shadows of `apps/desktop/src/styles/`; nothing under 12 px; `ui-snapshot.mjs` takes `--look`, `--out`, `--contrast`."
2. The command palette's `lib/palette.ts` became `lib/commandPalette.ts`; SH-3 removes that one.
3. `AUTHOR_RINGS`: #6b5bb0 (2.96:1 on a selected row in Black) became #6d5db3.
4. The codemod maps full-opacity grounds to `surface-*`, drops `z-[1]`; resize handles, dialogs and tooltips got their layer by hand; viewer containers use `bg-paper`, because `surface-paper` would recolour the overlays in them.
5. More tokens and utilities than listed: diff, find, flash, checker and ref colours, `--window-close`, `veil-*`, `mono`. In forced colours the neutral tokens are the system's.
6. The rule lives in `eslint-rules/ui.js` (as 5.8 imports it); rule and codemod tests are in `scripts/*.test.mjs`.
7. The side bar is 272 px and the brand word "Monolith", because the variables and the eyebrow class they used are gone.
8. CodeMirror leaves primitive types plain where its grammar does not tell them apart.
9. A terminal row is 20 px (Geist Mono's own line x 1.2), the reference's 1.65, not the 18.75 of shell.md 2.8; the estimate before a terminal opens follows.
10. Text size and code font have no control yet (AS-1); on a card in Black a hovered row is a hair lighter than a selected one, as drawn.
11. The merge of `main` (275abef) has git's own message without the co-author line; history is not rewritten.

## Not verified

200 % scaling; full-screen terminal programs; Windows high contrast in the running app (emulated only); the sign-in console against a real sign-in.
