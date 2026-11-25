# DS-3: overlays, cards, rows, states (report)

Date: 2026-11-25. Branch `task/ds-3`, on `main` a3dcec16, `task/ds-1` and `task/ds-2` (63605e7e) merged in. Spec: [redesign/design-system.md](../design/redesign/design-system.md) 2.6-2.12, 5.7, 5.10-5.12, package DS-3.

## What is built

- **Overlay registry** `lib/overlays.svelte.ts`: every menu, context menu, popover, dialog, the settings window, tooltip and notice is in it while it is mounted, with its kind, radius and `close`; it tells of coming, going, size and place; `closeFloating` closes menus and popovers by their state. `browser/pane.svelte.ts` freezes under `data-overlay` and cuts notices out.
- **Menus** (`ui/menu/`): `Menu` and `ContextMenu` with Label, Item, Picks, Pick, Toggle, Stepper, Add, Divider, Loading, Failed. A part that acts throws in a menu that picks (development). Type-ahead over words.
- **`Popover`** (with `Head`, an anchor, or the focus left outside) and **`PickList`** with `PickControl`: its own field or one outside (composer, address), first or no highlight, Tab, Add, Loading, Failed; "Nothing matches" stays and keeps Esc.
- **`Dialog`, `ConfirmDialog`, `Window`**: the parent decides when they close; the focus goes in and back, also through a menu that closed; `settleMs` gives the action a `Gate`. `Gate(ms, now)` in `gate.svelte.ts`, with `hide()`.
- **`CardList`** and `SettingRow ItemRow KidRow KidList TreeLines DetailRow KeyValueRow BarRow FileRow LogRow AddRow NavRow MasterRow TreeRow`; `PanelBody PageBody StickyFoot Bar Tabs ResizeHandle`.
- **`EmptyState ErrorState LoadingState`** (page, panel, row), `Notice NoticeCard Strip QuestionStrip DecisionFrame DecisionBox`, `CodeBlock DiffRow DiffRows`.
- **Gallery** sections with `acc webm plusf cont set ctxm changes gite limit weba dec` as drawn; scenes `design:layer-*` (both themes), `design:layers-keys`, `design:diff-400` (`scripts/ui/layers.mjs`), row and layer sizes in `scripts/ui/sizes.mjs`.
- **Fixed in DS-2's files:** tabs and `Chips` tabs asked a refusing parent twice for one press and again when focus came back (`tab-keys.ts`); the idle ring is 1.5 px as drawn (a border is 1); `Switch` and `Input` take their name from the settings row; `Select` is made of `Menu`.

## How it was checked

| What | Result |
|---|---|
| `design:*`, 38 scenes, headless Edge | all pass |
| `ctxm changes acc webm plusf cont set` beside the pictures, Black and Fog; `gite weba dec limit` by the computed boxes of the reference's markup | same within 1 px, but for C1-C8 and the deviations below |
| sizes of rows, cards, bars, layers | within 1 px in both themes, three text sizes, 125 % and 200 % |
| keys and pointer, in Edge (`design:layers-keys`) | menus, context menu by Shift+F10 and menu key, a menu in a popover, pick list, dialogs, a dialog and a menu over the settings window; Esc from the top; focus back to the trigger |
| `*.dom.test.ts`, happy-dom | Esc order, a dialog over the window closes alone, focus, settling, roving, pick lists, the pane freezes under every overlay and only shrinks for a notice, pick menu with an action throws |
| 400 rows of a diff | longest task 7-15 ms opening, 6-9 ms scrolling, on the shared machine |
| forced colours, reduced motion, contrast, focus, 24 px targets | scenes pass; looked at |
| `pnpm -C apps/desktop test` | 1666 + 92 passed; `node --test scripts/*.test.mjs` 61; production build, `check-dev-mocks.mjs` |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |

## Deviations

1. `PickList` is our own, not bits-ui `Command`: its field may stand outside, it has no second idea of what is selected, and it is driven by one set of keys.
2. `ItemRow` has `option` (one of a `RadioGroup`) in place of `as`; `onclick` makes it a button.
3. More than listed: `KidList`, `DecisionBox`, `Menu.Loading/Failed`, `PickList.Add/Failed`, `CardList.busy`, `PickItem.sub`, `ItemRow.detailTone`, `surface-own` (the ground a sticky part stands on), `ui.showMore`, `ui.showAll`, `ui.unsaved`, `ui.status.removed`, `ui.status.inside`.
4. The account menu of the gallery has no Codex row (R12); a signed-out account stands there so its height is checked.
5. A pick list's field shows its focus and the first row is highlighted, which the pictures leave out.
6. A fold of a diff that nobody can unfold is a plain band, not a disabled button.
7. `DiffRows` puts 40 rows into the page per frame, so a long one never takes a whole frame.
8. A question is one strip or dialog: where the next replaces it in place, the caller keys it, so its "yes" settles again.
9. A bare text area shows its focus on its card's border.
10. The first merges of `main` and `task/ds-2` on 2026-11-25 carry git's own message.

## Not verified

The overlays over a live page in the running app (no area uses them yet, BR-3); a real screen reader; Windows' own high contrast and scaling (emulated in Edge).
