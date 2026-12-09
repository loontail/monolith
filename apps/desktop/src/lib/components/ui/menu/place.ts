// Where menus and popovers stand, and what the overlay registry knows of them.

import { FRAME_GAP, PANEL_RADIUS } from '$lib/sizes';

/**
 * What a panel hangs from, measured as it stands without the press that shrinks it into itself
 * (lib/pressLight.ts, a scale about its middle): a panel opened on a press never follows that press
 * as it goes in and comes back. Its element is kept for the scrollers the panel follows. Gone from
 * the page or not drawn (a row its list let go of as it scrolled, a trigger hidden), it stands where
 * it was last measured, as the floating layer keeps an element's place.
 */
export function steadyAnchor(el: HTMLElement): {
  getBoundingClientRect(): DOMRect;
  contextElement: HTMLElement;
} {
  let last: DOMRect | null = null;
  return {
    contextElement: el,
    getBoundingClientRect() {
      if (last && (!el.isConnected || el.getClientRects().length === 0)) return last;
      last = unpressed(el);
      return last;
    },
  };
}

/** `el`'s box without the scale it has now, mid-press too: undone about its middle. */
function unpressed(el: HTMLElement): DOMRect {
  const box = el.getBoundingClientRect();
  const scale = Number.parseFloat(getComputedStyle(el).scale);
  if (!(scale > 0) || scale === 1) return box;
  // To the fraction of a px (offsetWidth would round its size to whole px), on the layout's own grid,
  // 1/64 of a device pixel in Chromium (WebKit's 1/64 of a CSS px falls on it too): undone frame by
  // frame, the box would wobble across a pixel's edge by a float's error, and the panel with it.
  const unit = 64 * (window.devicePixelRatio || 1);
  const grid = (v: number): number => Math.round(v * unit) / unit;
  const [width, height] = [grid(box.width / scale), grid(box.height / scale)];
  return new DOMRect(
    grid(box.x + (box.width - width) / 2),
    grid(box.y + (box.height - height) / 2),
    width,
    height,
  );
}

/** They keep this far from the window's edge, px. */
export const WINDOW_GAP = FRAME_GAP;

/** The corner radius of their panel, px (rounded-lg: its rows' 6 and the 8 they stand in). */
export { PANEL_RADIUS };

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
