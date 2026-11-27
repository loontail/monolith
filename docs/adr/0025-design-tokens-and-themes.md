---
status: accepted
date: 2026-11-25
decision-makers: the user (the redesign's reference, 2026-11-24); the lead agent (docs/design/redesign/plan.md R15, R23); DS-1
---

# Design tokens: two themes from one stylesheet, closed scales, held by lint and tests

## Context and Problem Statement

The redesign has two themes, Black and Fog, one text scale and a rule that nothing is under 12 px. Before it the app had two shadcn palettes, 23 pixel text sizes (418 uses under 12 px), 11 radii, hard-coded colours in 15 files and a light theme nobody could read in places: invisible selected tabs, dark-only syntax, log and JSON colours, terminals black in both themes. How do the colours and sizes become one thing that later packages cannot break? The values are in [redesign/design-system.md](../design/redesign/design-system.md) 2.

## Decision Drivers

* Text at 4.5:1 on every ground it stands on, in both themes; marks at 3:1.
* Live switching of theme, text size and code font, also in xterm.js, CodeMirror and the sandboxed viewer frames, none of which can simply inherit CSS.
* 280 components had to change at once, and some 40 packages follow: the rules must hold without a reviewer.
* No new dependency.

## Considered Options

* A. CSS variables per theme on `data-theme`, Tailwind 4 utilities over them with closed scales, a small JavaScript copy that a test compares, a codemod, and an ESLint rule (chosen).
* B. Keep the shadcn names and change their values.
* C. Generate CSS and TypeScript from one JSON file.

## Decision Outcome

Chosen option: **A**.

* **One stylesheet holds the values.** `styles/tokens.css`: both themes, three text sizes, more contrast. `data-theme`, `data-text-size` and `--code-font` on `<html>` are the only switches; there is no `.dark` class. A subtree with its own `data-theme` is drawn in that theme.
* **Surfaces carry the selection.** `surface-ground|side|card|detail|paper` paint a ground and set `--selected`, because one selected colour cannot be seen on both `side` and `card` in Fog.
* **Closed scales.** `styles/theme.css` clears Tailwind's colours, text sizes, radii and shadows; layers have names. A colour or size that is not listed does not exist, and `monolith/ui-tokens` asks Tailwind (`eslint-rules/tailwind.js`) whether a colour class in a class string builds any CSS.
* **What is applied is one object.** `lib/theme.svelte.ts`: `applyLook` writes the root element and `look`; terminals and editors subscribe (`onLook`), frames get a message. A module that builds a view from it reads it with `lookNow()`, untracked: the effect that builds the view must not build it anew (`rules.test.ts`). `lib/palette.ts` repeats the tokens xterm.js and the tests need, and holds the contrast arithmetic. `minimumContrastRatio` and `readable()` keep the colours programs choose legible.
* **The first frame is right** (SH-4). `src-tauri/look.rs` reads the three settings before the window is built. The window is built hidden with the user's theme (the page's colour scheme follows it), gets the theme's ground and is shown then. An initialization script puts the attributes and the ground on the root element before the page's first line (a fixed template, `look.js`, called with whitelisted values); `applyLook` takes the ground away again. The script stays the window's, so a page that is loaded again (its process ended, a reload) takes the look the page applied last from the window's session storage, where `applyLook` keeps it, as far as the same whitelist allows it. `app.html` names no theme and no `color-scheme`: either would win for the first frames. The window's theme and ground follow the setting and the system.
* **Code has four syntax colours**: keywords, strings, numbers, comments. Names are plain text, in the chat and in the editor.
* **Identity colours are data** (`lib/identity.ts`): the same in both themes, 4.5:1 under white letters, 20 degrees of hue away from the states.
* **Held by machines.** `monolith/ui-tokens` (ESLint) refuses fixed colours, pixel sizes, old names and text under 12 px, without exceptions but the dev mocks and generated bindings. `palette.test.ts` compares the copy with the stylesheet and asserts every contrast; `rules.test.ts` covers stylesheets and editor themes and finds variables nobody defines; `ui-snapshot.mjs` counts text under 12 px on every capture and lists low contrast with `--contrast`.
* **Moved by a codemod**, one pass over each class string, run once (DS-1). It was deleted with the last old name (DS-4); `monolith/ui-tokens` keeps the old names out.

### Consequences

* Good, because a new colour is one line in each theme, and a wrong one fails a test.
* Good, because a theme change reaches open terminals, editors and previews without a reload.
* Bad, because the copy in `palette.ts` must be edited with the stylesheet (the test says so). The fonts and the two grounds are in `look.rs`, too (a Rust test says so).
* Bad, because a component that paints `bg-side` instead of `surface-side` has the faint selection in Fog until rule B (DS-2) refuses it.
* Neutral: on a card in Black a hovered row (#1e1e1e) is a hair lighter than a selected one (#1c1c1c), as the reference draws it.

### Confirmation

* `palette.test.ts`, `theme.test.ts`, `identity.test.ts`, `utils.test.ts`, `rules.test.ts`, `scripts/ui-rules.test.mjs`.
* Every dev-mock scene of the snapshot runner in Black, in Fog, in Large and in Small, and the running app switched live: [reports/ds-1.md](../reports/ds-1.md).

## Pros and Cons of the Options

### B. Keep the shadcn names

* Good, because no component changes.
* Bad, because `muted`, `accent`, `popover` and `input` mean grounds the design does not have, and text under 12 px would stay.

### C. Generate from JSON

* Good, because one file is the source of both.
* Bad, because it adds a build step and a file nobody reads, for about forty values a test can compare.
