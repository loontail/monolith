// How menus look, for every menu the app has (and the pick lists, which look as menus do): the
// panel, its rows, the row at the end that adds something, the words over a group, the line between
// groups. A menu that opens from a button and the menu of a right click look the same.

import { ROW, ROW_GAP as ROW_GAP_SIZE } from '../base/sizes';
import { tv } from '../tv';

/**
 * A panel over the page. Its place and scrolling come from what opens it; it grows out of its corner
 * that faces what opened it and shrinks a little toward it as it fades going, alike on every system
 * (theme.css `pop-motion`; the origin is each content's `origin-(…)`). Going it takes no click: one
 * meant for what is under it reaches that, and a second click on a row cannot pick it again.
 * `data-quiet`: opened by the pointer, the focused pick is not lit yet. Its rows stand 8 px in, as
 * the side bar's do in its pane, 6 round in its 14. Under glass a plate nearly solid with its rim
 * inside its own box (theme.css `frost`, `frost-pop`): no border.
 */
export const menuPanel =
  'z-pop min-w-menu overflow-x-hidden overflow-y-auto rounded-lg border border-line-strong surface-card p-inset text-base text-fg shadow-pop outline-none select-none [--field:var(--ground)] [&[data-quiet]_[data-highlighted]]:bg-transparent data-[state=closed]:pointer-events-none! pop-motion frost frost-pop';

/**
 * 2 px between a row and the row before it: a lit row and the one beside it never touch. Every kind
 * of row has it, and so has a group of picks, so it holds between any two of them.
 */
export const ROW_GAP = '[&+&]:mt-rows';

/**
 * What a row of a menu and of a pick list is: inside the panel's padding, rounded, 30 high as the
 * side bar's, its words 10 from its start, 8 from its end and 10 from its mark. Its padding over and
 * under leaves the height to the least (a mark of 24 fills it); words of a larger size grow it. Its
 * line height comes after any size of its words (a size given later would drop it in the merge).
 */
export const rowBox = 'min-h-row gap-icon rounded-sm ps-row-x pe-row-end py-0.5 leading-row';

/** What `rowBox` and `ROW_GAP` come to, px: a row of one line, and the space before the next. */
export const ROW_PX = ROW;
export const ROW_GAP_PX = ROW_GAP_SIZE;
/**
 * A pick list's row that adds, with the line over it and the space above that (`PickListAdd`): the
 * line's 6 px over and under it (`menuLine`'s `my-1.5`).
 */
export const ADD_PX = 6 + 1 + 6 + ROW_PX;
/**
 * The words over a group (`menuLabel`) of one line, at every size of the words: 6 over its line of
 * 18, 4 under it.
 */
export const LABEL_PX = 6 + 18 + 4;

/** How high `count` rows of one line stand, from the top of the first to the foot of the last. */
export function rowsPx(count: number): number {
  return count * ROW_PX + Math.max(0, count - 1) * ROW_GAP_PX;
}

/**
 * How high a pick list stands (its `max`) that shows `rows` rows of one line and no part of the next:
 * under the words of `labels` groups, over `adds` rows that add, in one block under one line.
 */
export function listPx({ rows, labels = 0, adds = 0 }: { rows: number; labels?: number; adds?: number }) {
  const under = adds > 0 ? ADD_PX + (adds - 1) * (ROW_GAP_PX + ROW_PX) : 0;
  return labels * LABEL_PX + rowsPx(rows) + under;
}

/**
 * A row pressed, at once (theme.css gives what is pressed the press's time): a shade over the light it
 * is lit by, a step down from it (`--row-pressed`, the frost's; else the app's `--pressed`), never on
 * one that is off. By what the row's element is: a pick list's option, a row that is a button (a
 * popover's), the box inside a row's element that draws its ground (the row that adds).
 */
export const rowPressed = {
  option: '[&:active:not([aria-disabled=true])]:[--veil:var(--row-pressed,var(--pressed))]',
  button: 'down:[--veil:var(--row-pressed,var(--pressed))]',
  inner:
    '[background-image:linear-gradient(var(--veil),var(--veil))] group-active:[--veil:var(--row-pressed,var(--pressed))]',
} as const;

/**
 * A row. `tall` ones have a second line (48 high). The row the keys or the pointer are at is lit, by
 * its ground alone, without a ring: under the pointer, or with the focus of the keys. A menu that
 * opens on its pick by a click lights nothing until one of them comes; the row of a submenu that is
 * open stays lit. Pressed it is shaded at once (`rowPressed`). A row that is off is all in the colour
 * of what is off; a dimmed one still acts, so its words keep their contrast and only turn muted.
 */
export const menuRow = tv({
  base: `flex w-full items-center text-left text-base ${rowBox} ${ROW_GAP} text-fg focus-visible:outline-none data-disabled:disabled-ink [&[data-highlighted]:is(:hover,:focus-visible)]:bg-hover [&[data-highlighted]:active:not([data-why],[data-disabled],[aria-disabled=true])]:[--veil:var(--row-pressed,var(--pressed))] data-[state=open]:bg-hover data-why:disabled-ink data-dim:text-muted forced-colors:data-highlighted:outline forced-colors:data-highlighted:outline-[Highlight]`,
  variants: {
    tall: { true: 'min-h-row-2' },
    danger: { true: 'text-error [&[data-highlighted]:is(:hover,:focus-visible)]:bg-error-soft' },
    /** The last row, under a line of its own: "Link an AI account". Muted until it is lit. */
    add: {
      true: 'text-muted [&[data-highlighted]:is(:hover,:focus-visible)]:text-fg',
    },
  },
});

/**
 * The words over a group of rows: "Commit and push as", on its rows' line of words. They stand 6
 * under the top of their box as a row's words do under its top, so at the panel's top they are as
 * far from its edge as from its side (8 of padding and 10 in), and under a line as far from it as a
 * row's words; 4 over the first of their rows, nearer to those than to what is above. Its lines are
 * 18 high whatever the size of the words, so a list of a group's rows can end at a row's foot
 * (`LABEL_PX`); words that wrap make it higher.
 */
export const menuLabel = 'flex px-row-x pt-1.5 pb-1 text-caption leading-line text-muted wrap-anywhere';

/**
 * The line between groups, and over the row that adds: through the panel's padding to a pixel from
 * its edges, on the inner side of the glass's rim, in the rim's tone (drawn over the rim its ends
 * would double it); 6 over and under it. It stands in that padding: in the panel, or in a scroller
 * of the panel that takes the padding into its box (`menuScroll`); in a box that scrolls without it,
 * the line would widen what scrolls.
 */
export const menuLine = '-mx-[calc(var(--space-inset)-1px)] my-1.5 h-px bg-line glass:bg-rim';

/**
 * A part of the panel that scrolls alone (`data-menu-scroll`): it takes the panel's padding into its
 * box, so a line in it still runs from the panel's one edge to the other and its scroll bar stands at
 * the panel's edge.
 */
export const menuScroll = '-mx-inset min-h-0 overflow-y-auto px-inset';

/**
 * The two lines of a row: the name, and under it what it says more. Their lines are 18 and 17 high
 * whatever the size of the words, so a row of two stands on whole pixels (48, `min-h-row-2`).
 */
export const menuLines = 'grid min-w-0 flex-1 gap-px leading-line';

/** The second line of a row: smaller, as close to the name as the name's own lines. */
export const menuSecond = 'text-label leading-second';

/**
 * The second line of a row, by what it says. A quiet one is in the secondary tone: the frost of a
 * menu may stand over a page, where the faintest does not read on a lit row.
 */
export const menuDetail = {
  fg: 'text-fg',
  muted: 'text-muted',
  faint: 'text-muted',
  attention: 'text-attention',
  ok: 'text-ok',
  error: 'text-error',
  info: 'text-info',
} as const;
