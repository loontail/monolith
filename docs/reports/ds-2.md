# DS-2: controls, identity marks, icons (report)

Date: 2026-11-25. Branch `task/ds-2`, on `main` a3dcec16 and `task/ds-1` 6c2de52c (merged in). Spec: [redesign/design-system.md](../design/redesign/design-system.md) 2.1, 2.6-2.10, 5.1, 5.6, 5.8, 5.10-5.12.

## What is built

- **Primitives** (`src/lib/components/ui`, one entry `ui/index.ts`, types in `types.ts`): `Pressable`, `Button`, `IconButton`, `PanelButton`, `Spinner`; `Switch`, `Checkbox`, `RadioGroup`, `Radio`, `ChoiceTiles`, `Segmented`, `Chips`, `Select`, `Slider`; `Field`, `Input`, `SearchField`, `FieldToggle`, `Textarea`, `FilePick`; `Tip` and `Tooltip.Provider`; `StateMark`, `AccountAvatar`, `ProfileRing`, `HostBadge`, `CountBadge`, `RefPill`, `StatusLetter`, `BrandMark`; `Keys`, `ProgressBar`, `Divider`, `CodeText`, `MonoText`, `Skeleton`; `use:fullText`.
- **One tooltip for the page** (`tip.ts`, `TipLayer`): an element says its tooltip in attributes, so a mark in each of two thousand rows costs an attribute and no closing menu waits for one. 300 ms of rest, at once beside the last one and with Tab or an arrow, never on focus that is handed back; Esc, a press, a scroll end it.
- **A value is bound or has a listener.** With `onchange` a control shows what its parent says: a refused or failed change never looks made.
- **`why` and `busy`:** `aria-disabled`, the reason as tooltip and description, no click, no key, no submit; the control keeps its place and focus.
- **Icons:** `ui/icons`: fourteen of our own and lucide's under their names; stroke 1.6.
- **Wrappers** for the old views: `IconButton`, `Shortcut`, `StateIcon`, `ProfileAvatar`, `Mark`.
- **Strings** `ui.*`, with names for Git's letters.
- **Lint rule B** (`eslint-rules/primitives.js`, `ui-classes.js`) and `ui-debt.json` (232 files) with `scripts/ui-debt.test.mjs`.
- **Gallery** `?gallery` (debug builds only; `check-dev-mocks.mjs` proves it is not in the build) and scenes `design:*` (`scripts/ui/design.mjs`, sizes in `scripts/ui/sizes.mjs`).
- Added when the package was finished: `hit-area` (controls under 24 px are pressed within 24, 2.8), the focus of a field that is wrong, letters that stay in the middle of small rings, the spinner of a primary button under forced colours, scenes for scaled displays, focus and targets. `*.dom.test.ts` run in happy-dom.

## How it was checked

| What | Result |
|---|---|
| `design:*`, 16 scenes, headless Edge | all pass |
| sizes of every primitive and of the controls with the reference's words (109 names) | within 1 px in Black and Fog, Normal, Small, Large, 125 % and 200 % scaling |
| keyboard walk | Tab reaches every control in order with its focus seen; Enter, Space, arrows, Home, End, typing, Esc do what 2.10 says |
| accessibility tree | every control and mark has a name, none twice; reasons are descriptions |
| focus, targets | 3:1 and not cut for every control in both themes; every control at least 24 x 24 |
| reduced motion, forced colours, more contrast (emulated) | nothing moves, spinner lit; what is on, chosen or a mark differs from what is not; looked at |
| contrast, small text | nothing under 4.5:1, nothing under 12 px in the gallery |
| the gallery beside the reference's pictures (`work slook slink git ctxm acc`); the other drawn controls by the widths measured in the reference's markup | same, but for C1-C8 and the deviations below |
| 16 old scenes in Black and Fog with the wrappers | right, nothing under 12 px or 4.5:1 |
| tests | `pnpm -C apps/desktop test` 1519 + viewers, `node --test scripts/*.test.mjs` 61, production build and `check-dev-mocks.mjs` |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |

## Deviations

1. `Tip` is attributes and one layer, not a bits-ui tooltip around each element (see above); `Tooltip.Provider` still feeds the old tooltips until DS-4.
2. `Select` is a menu of radio items with its own type-ahead: bits-ui takes a space for a press, so "claude w" would have picked the first Claude account.
3. A field that is wrong keeps its red border when focused and gets a 1 px `fg` ring; `fg` in place of red is 2.5:1 against it.
4. More than listed: `PanelButton.mark` `failed`, `Select.open`, `minHeight` and `mono` of `Textarea`, `StatusLetter.to`, `SliderProps.onchange`; CSS variants `over:` and `down:` (hovered or pressed and usable), `--field` (a field's ground; `ground` in popovers).
5. Avatar and ring letters are drawn (`::before`), so type-ahead and copied text have the names only. Two wide letters are narrowed to a small ring.
6. The Inbox count ends at "99+".
7. R12: the `slink` tiles of the reference (Claude, Codex) are not in the gallery; their measures are checked on other words.
8. Lint B allows looks on `Pressable` and forbids colours and sizes in the `class` of every other primitive.

## Not verified

Windows' own high contrast and 200 % scaling in the running app (both emulated in Edge, the same engine); a real screen reader; the app in WebView2 (the gallery ran in Edge).
