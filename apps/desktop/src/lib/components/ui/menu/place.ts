// Where menus and popovers stand, and what the overlay registry knows of them.

/** They keep this far from the window's edge, px. */
export const WINDOW_GAP = 8;

/** The corner radius of their panel, px (rounded-pop: its rows' 6 and the 4 they stand in). */
export const PANEL_RADIUS = 10;

/**
 * How long the pointer rests on the row of a submenu before it opens, ms: one that only passes
 * over it on its way down the menu opens nothing. The way to an open one keeps it open.
 */
export const SUB_OPEN_DELAY = 120;

/** The height of a menu that ends with the last of its first picks; undefined when it has no more. */
export function heightOfPicks(menu: HTMLElement, picks: number): number | undefined {
  const rows = menu.querySelectorAll('[role="menuitemradio"]');
  const last = rows[picks - 1];
  if (!last || rows.length === picks) return undefined;
  const box = menu.getBoundingClientRect();
  // It grows in, so for a moment it is drawn smaller than it is.
  const drawn = box.height / menu.offsetHeight;
  const end = (last.getBoundingClientRect().bottom - box.top) / drawn + menu.scrollTop;
  const { paddingBottom, borderBottomWidth } = getComputedStyle(menu);
  return Math.round(end + parseFloat(paddingBottom) + parseFloat(borderBottomWidth)) || undefined;
}
