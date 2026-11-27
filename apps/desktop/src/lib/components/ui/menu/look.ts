// How menus look (design-system.md 2.10, "Menus and popovers"), for every menu the app has: the
// panel, its rows, the row at the end that adds something, the words over a group.

import { tv } from '../tv';

/**
 * A panel over the page. Its place, motion and scrolling come from what opens it. `data-quiet`: opened
 * by the pointer, the focused pick is not lit yet.
 */
export const menuPanel =
  'z-pop min-w-[200px] overflow-x-hidden overflow-y-auto rounded-lg border border-line-strong surface-card p-1.5 text-base text-fg shadow-pop outline-hidden select-none [--field:var(--ground)] [&[data-quiet]_[data-highlighted]]:bg-transparent data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]';

/**
 * A row. `tall` ones hold a mark of 24 px and more, or a second line. The row the keys or the pointer
 * are at is lit: under the pointer, or with the focus of the keys. A menu that opens on its pick by a
 * click lights nothing until one of them comes; the row of a submenu that is open stays lit. A row
 * that is off fades; a dimmed one still acts, so its words keep their contrast and only turn muted.
 */
export const menuRow = tv({
  base: 'flex w-full min-h-9 items-center gap-3 rounded-sm px-2.5 py-1.5 text-left text-base text-fg focus-inset data-disabled:opacity-45 [&[data-highlighted]:is(:hover,:focus-visible)]:bg-hover data-[state=open]:bg-hover data-why:opacity-45 data-dim:text-muted forced-colors:data-highlighted:outline forced-colors:data-highlighted:outline-[Highlight]',
  variants: {
    tall: { true: 'py-2' },
    /** In a context menu: one size for every area. */
    compact: { true: 'min-h-8 py-[5px] text-row' },
    danger: { true: 'text-error [&[data-highlighted]:is(:hover,:focus-visible)]:bg-error/10' },
    /** The last row: "Link an AI account". */
    add: {
      true: 'mt-1.5 min-h-10 rounded-none border-t border-line pt-[11px] pb-2 text-muted [&[data-highlighted]:is(:hover,:focus-visible)]:text-fg',
    },
  },
  compoundVariants: [{ tall: true, compact: true, class: 'min-h-8 py-[5px]' }],
});

/** The words over a group of rows: "Continue in". */
export const menuLabel = 'px-2.5 pt-2 pb-1 text-label wrap-anywhere text-faint';

/** The second line of a row, by what it says. */
export const menuDetail = {
  fg: 'text-fg',
  muted: 'text-muted',
  faint: 'text-faint',
  attention: 'text-attention',
  ok: 'text-ok',
  error: 'text-error',
} as const;
