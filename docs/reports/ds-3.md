# DS-3: overlays, cards, rows, states (report)

Date: 2026-11-25. Branch `task/ds-3`, `main` 81b39d60 merged (DS-1, DS-2 after its review, AI-4, PT-1, BR-1 and CT-2 in it). Spec: [redesign/design-system.md](../design/redesign/design-system.md) 2.6-2.12, 5.7, 5.10-5.12, package DS-3.

## What is built

- **Overlay registry** `lib/overlays.svelte.ts`: every menu, context menu, popover, dialog, the settings window, tooltip and notice is in it while it is mounted, with its kind, radius and `close`; it tells of coming, going, size and place; `closeFloating` closes menus and popovers by their state. `browser/pane.svelte.ts` freezes under `data-overlay` and cuts notices out.
- **Menus** (`ui/menu/`): `Menu` and `ContextMenu` with Label, Item, Picks, Pick, Toggle, Stepper, Add, Divider, Loading, Failed. A part that acts throws in a menu that picks (development). Type-ahead over words.
- **`Popover`** (with `Head`, an anchor, or the focus left outside) and **`PickList`** with `PickControl`: its own field or one outside (composer, address), first or no highlight, Tab, Add, Loading, Failed; "Nothing matches" stays and keeps Esc.
- **`Dialog`, `ConfirmDialog`, `Window`**: the parent decides when they close; the focus goes in and back, also through a menu that closed; `settleMs` gives the action a `Gate`. `Gate(ms, now)` in `gate.svelte.ts`, with `hide()`.
- **`CardList`** and `SettingRow ItemRow KidRow KidList TreeLines DetailRow KeyValueRow BarRow FileRow LogRow AddRow NavRow MasterRow TreeRow`; `PanelBody PageBody StickyFoot Bar Tabs ResizeHandle`.
- **`EmptyState ErrorState LoadingState`** (page, panel, row), `Notice NoticeCard Strip QuestionStrip DecisionFrame DecisionBox`, `CodeBlock DiffRow DiffRows`.
- **Gallery** sections with `acc webm plusf cont set ctxm changes gite limit weba dec` as drawn; scenes `design:layer-*` (both themes), `design:layers-keys`, `design:diff-400` (`scripts/ui/layers.mjs`), row and layer sizes in `scripts/ui/sizes.mjs`.
- **Fixed in DS-2's files:** the idle ring is 1.5 px as drawn (a border is 1); `Switch` and `Input` take their name from the settings row; `Select` is made of `Menu`.

### After DS-2 landed

- **One select, one row of tabs:** DS-2's review had given `Select` a menu of its own again. What it does is the menu's now, so every menu that picks does it and `Select` stays made of `Menu`: the focus goes to the choice in the next frame, after the press that opened it, and the choice into the middle of a long list; `Menu.Content maxPicks` ends a menu with its eighth row, as high as the rows are; `Menu.Empty`; an empty string is a value (`choice.ts`); the focus goes back after a press outside; a held key presses no row; the menu is named by its trigger. `PickRow` is gone (`MenuRow`). `Tabs` and `Chips` tabs share `TabRow` (`tab-keys.ts` is gone).
- **A held Enter** takes no row of a pick list. Dialogs, the window, popovers and edges keep a caller's listeners; triggers take an `id`.
- **Long words:** one that has no place to break widened a card by its whole length. Cards, kids, details, pages and the commit block have one column that may be narrower; values and statuses are cut at half of their row; states, decisions, dialogs, info popovers and pick lists wrap; everything that is cut has its whole text as the tooltip.
- **Page states** that do not fit scroll from their title on; centred, they ran out over their top.
- **Checks:** every layer is compared with `complete`, fits, is read (4.5:1) and named (`scripts/ui/names.mjs`); layers under both forced-colour schemes; the focus of every control in a layer; long words in the gallery for every row, state and layer.

### After the second review

Twenty findings, all fixed (`main` 810a2795 with SH-1 merged first, b79d66a9 with GT-1a at the end):

- **Pick lists:** a field outside the list (`control.field`: composer, address) is the list's field, so the list takes no focus; rows that become others in place, or that cannot be picked any more, are followed; a list that holds only its Add row stays a list box.
- **Layers:** a dialog or the window closes menus and popovers when it opens, by a key or a question too, and the focus goes back to what opened them; the right button outside closes a menu or popover; `around.ts` (was `row-label.ts`) says what a control stands in: a settings row names no field of its layers, nor one a `Field` names; in development a control in a button and a dialog in a menu or popover throw.
- **Dialogs:** without a control the focus starts on the safe button; footers wrap; a confirm's long label is cut with its tooltip. `open` of Dialog, ConfirmDialog and Window may be bound (only the parent changes it).
- **Menus:** the current choice picked again asks nothing (also radio groups, segments, tiles, chips); the zoom's buttons leave the focus on the row.
- **Rows:** the tree lines have no box in the row (kids stood 11 px too far right); `work` and `inbox` are gallery compositions, equal to the reference's markup in Black and Fog, and `sizes.mjs` checks the kid's mark, name and second level; a file row without an action has its counts 14 px from the edge; a selected tree row is `text`; busy ItemRow and MasterRow show a spinner; `BarRow.title`.
- **Narrow places:** strips and notices put their buttons on a line of their own; a popover head's right part gives way; `CodeBlock` is padded 10 13; Show all of a diff gives the focus to the first row that came.
- **Checks:** `design:layers-keys` walks the composer's `/` list, Ctrl K over every floating layer, a question from a popover, the right button beside menus and popovers, the zoom with the mouse, a long project name and Show all.
- **Run:** `design:*` 51 scenes pass (400 rows: 12.5 ms opening, 8 ms scrolling); `pnpm -C apps/desktop test` 1965 + 92 after the last merge; `node --test scripts/*.test.mjs` 72; `check.ps1 -Fast` 8 passed. No Rust changed.

## How it was checked

| What | Result |
|---|---|
| `design:*`, 49 scenes, headless Edge | all pass |
| `ctxm changes acc webm plusf cont set` beside the pictures, Black and Fog; `gite weba dec limit` by the computed boxes of the reference's markup | same within 1 px, but for C1-C8 and the deviations below; looked at again after the merge |
| sizes of rows, cards, bars, layers | within 1 px in both themes, three text sizes, 125 % and 200 % |
| keys and pointer, in Edge (`design:layers-keys`) | menus, context menu by Shift+F10 and menu key, a menu in a popover, pick list, dialogs, a dialog and a menu over the settings window; Esc from the top; focus back to the trigger |
| `*.dom.test.ts`, happy-dom | Esc order, a dialog over the window closes alone, focus, settling, roving, pick lists, the pane freezes under every overlay and only shrinks for a notice, pick menu with an action throws |
| 400 rows of a diff | longest task 11-16 ms opening, 7-10 ms scrolling, the machine at 97 % load |
| forced colours, reduced motion, contrast, focus, 24 px targets | scenes pass; looked at |
| `pnpm -C apps/desktop test` | 1804 + 92 passed; `node --test scripts/*.test.mjs` 61; production build, `check-dev-mocks.mjs` |
| old scenes with the shared parts (`settings-window limit-notice quit card-permission chat-demo sidebar-states tooltip settings-general`), `--contrast --focus` | right |
| `check.ps1 -Fast` | 8 passed, 0 failed, 0 skipped |
| `check.ps1`, full, on `main` b79d66a9 merged | 11 passed and `cargo-test` failed; `cargo-test` alone passed on its fourth run (see below) |

### Load flakes of the full gate

The machine stood at 96 % load (ten agents). No Rust changed on this branch; every failure was in code of other packages, and each test passed alone three times of three:

- `monolith-browser` live tests, a different one in each of four runs: `identities_are_apart_and_wiped_at_exit` (`Os("0x800700AA")`, a folder still busy when it is opened again), `tabs_navigate_hide_and_stop` (a browser process alive after 15 s), `a_kept_profile_is_signed_in_after_a_restart` (`FolderInUse`), `choices_reach_what_is_being_opened` (`0x800700AA`), `stopping_an_identity_ends_what_is_being_opened` (its files not free within 8 s). All of them wait for a browser process of WebView2 to end, which took longer than their bounds under this load. The whole `--lib` suite alone also failed one of them once.
- `monolith-bridge` `traffic::a_flood_of_rejections_is_rate_limited`: Windows error 10055 (no buffer space for sockets), as in ai-1.md and w4-08b.md.

## Deviations

1. `PickList` is our own, not bits-ui `Command`: its field may stand outside, it has no second idea of what is selected, and it is driven by one set of keys.
2. `ItemRow` has `option` (one of a `RadioGroup`) in place of `as`; `onclick` makes it a button.
3. More than listed: `KidList`, `DecisionBox`, `Menu.Loading/Failed/Empty`, `PickList.Add/Failed`, `CardList.busy`, `PickItem.sub`, `ItemRow.detailTone`, `surface-own` (the ground a sticky part stands on), `ui.showMore`, `ui.showAll`, `ui.unsaved`, `ui.status.removed`, `ui.status.inside`.
4. The account menu of the gallery has no Codex row (R12); a signed-out account stands there so its height is checked.
5. A pick list's field shows its focus and the first row is highlighted, which the pictures leave out.
6. A fold of a diff that nobody can unfold is a plain band, not a disabled button.
7. `DiffRows` puts 40 rows into the page per frame, so a long one never takes a whole frame.
8. A question is one strip or dialog: where the next replaces it in place, the caller keys it, so its "yes" settles again.
9. A bare text area shows its focus on its card's border.
10. The first merges of `main` and `task/ds-2` on 2026-11-25 carry git's own message.
11. A select with groups is one radio group per label (named by it), not one for all.
12. A control in a pressable row (`ItemRow`, `KidRow`, `SettingRow`, `NavRow`, `MasterRow` with `onclick`) is not laid beside the row's button: in development it throws, as any control in a `Pressable` does. A row with controls has no `onclick`; GP-3's Name and Email rows, which become a field on a click, drop their `onclick` while they are edited.
13. `QuestionStrip` takes `onclose`, as the listing has it, for the browser's notes ("saved", "not saved", "refused").

## Not verified

The overlays over a live page in the running app (no area uses them yet, BR-3); a real screen reader; Windows' own high contrast and scaling (emulated in Edge).
