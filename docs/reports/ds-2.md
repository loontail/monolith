# DS-2: controls, identity marks, icons (report)

Date: 2026-11-25. Branch `task/ds-2`, `main` 96082870 merged (DS-1 and AI-4 in it). Spec: [redesign/design-system.md](../design/redesign/design-system.md) 2.1, 2.6-2.10, 5.1, 5.6, 5.8, 5.10-5.12.

## What is built

- **Primitives** (`src/lib/components/ui`, one entry `ui/index.ts`, types in `types.ts`): `Pressable`, `Button`, `IconButton`, `PanelButton`, `Spinner`; `Switch`, `Checkbox`, `RadioGroup`, `Radio`, `ChoiceTiles`, `Segmented`, `Chips`, `Select`, `Slider`; `Field`, `Input`, `SearchField`, `FieldToggle`, `Textarea`, `FilePick`; `Tip` and `Tooltip.Provider`; `StateMark`, `AccountAvatar`, `ProfileRing`, `HostBadge`, `CountBadge`, `RefPill`, `StatusLetter`, `BrandMark`; `Keys`, `ProgressBar`, `Divider`, `CodeText`, `MonoText`, `Skeleton`; `use:fullText`.
- **One tooltip for the page** (`tip.ts`, `TipLayer`): an element says its tooltip in attributes, so a mark in each of two thousand rows costs an attribute and no closing menu waits for one. 300 ms of rest, at once beside the last one and with Tab or an arrow, never on focus that is handed back; Esc, a press, a scroll end it.
- **A value is bound or has a listener.** With `onchange` a control shows what its parent says: a refused or failed change never looks made.
- **`why` and `busy`:** `aria-disabled`, the reason as tooltip and description, no click, no key, no submit; the control keeps its place and focus.
- **Icons:** `ui/icons`: fourteen of our own and lucide's under their names; stroke 1.6.
- **Wrappers** for the old views: `IconButton`, `Shortcut`, `StateIcon`, `ProfileAvatar`, `Mark`.
- **Strings** `ui.*`, with names for Git's letters.
- **Lint rule B** (`eslint-rules/primitives.js`, `ui-classes.js`) and `ui-debt.json` (230 files) with `scripts/ui-debt.test.mjs`.
- **Gallery** `?gallery` (debug builds only; `check-dev-mocks.mjs` proves it is not in the build) and scenes `design:*` (`scripts/ui/design.mjs`, sizes in `scripts/ui/sizes.mjs`).
- Added when the package was finished: `hit-area` (controls under 24 px are pressed within 24, 2.8), the focus of a field that is wrong, letters that stay in the middle of small rings, the spinner of a primary button under forced colours, scenes for scaled displays, focus and targets. `*.dom.test.ts` run in happy-dom.
- After the merge with AI-4: its rows in Settings (`SwitchRow`, `WindowRows`, `NotifyRows`) are made of `Switch` and `Button`, so no new file joined `ui-debt.json`; while a change of "Open when Windows starts" is on its way its switch is busy and keeps the focus (`rows.dom.test.ts`). `NotificationsSection` (gone) and `CliItem` (rewritten by AI-4) left the list.

## How it was checked

| What | Result |
|---|---|
| `design:*`, 16 scenes, headless Edge (100 %) and the running debug app in WebView2 on a display at 150 % | all pass |
| sizes of every primitive and of the controls with the reference's words (109 names) | within 1 px in Black and Fog, Normal, Small, Large, 125 % and 200 % scaling |
| keyboard walk | Tab reaches every control in order with its focus seen; Enter, Space, arrows, Home, End, typing, Esc do what 2.10 says |
| accessibility tree | every control and mark has a name, none twice; reasons are descriptions |
| focus, targets | 3:1 and not cut for every control in both themes; every control at least 24 x 24 |
| reduced motion, forced colours, more contrast (emulated) | nothing moves, spinner lit; what is on, chosen or a mark differs from what is not; looked at |
| contrast, small text | nothing under 4.5:1, nothing under 12 px in the gallery |
| the gallery beside the reference's pictures (`work slook slink git ctxm acc`); the other drawn controls by the widths measured in the reference's markup | same, but for C1-C8 and the deviations below |
| 16 old scenes in Black and Fog with the wrappers | right, nothing under 12 px or 4.5:1 |
| after the merge, Black and Fog, `--contrast --focus`: AI-4's rows (on, off, blocked, refused, unsupported), quit dialog, limit notice, Inbox, status bar, and 14 old scenes | right, nothing under 12 px or 4.5:1, every focus seen but the palette's one field (as on `main`) |
| the rows in the running app (fake-claude) | Space and a click save and hold after a reload |
| tests | `pnpm -C apps/desktop test` 1583 + 92, `node --test scripts/*.test.mjs` 61, production build and `check-dev-mocks.mjs`; no Rust in this package |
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
9. "No area code touched" holds but for AI-4's three rows: they came with a switch of their own after the list was made, and the list only gets shorter. AS-1 still draws their page.
10. A 1 px line is a whole number of the display's pixels, so on a display at 150 % three chips are 2 px narrower than drawn; `sizes.mjs` takes it out (`edges`).

## Not verified

Windows' own high contrast and 200 % scaling in the running app (both emulated, in Edge and in WebView2); a real screen reader; "Open when Windows starts" against the real registry (it would change the user's machine).
