// What scrolls under a pane's head ends on a line, not in empty space. A pane is the element that
// carries `data-pane` (the right panel, a column of the Git tab, a file's tab, the terminal), its
// head a `Bar` (`data-pane-head`). While a scroller of the pane is scrolled away from its top, the
// pane carries `data-scrolled`, and styles/theme.css draws a 1 px line at the head's foot; at the
// top it goes. Its owner sets `data-split` on the pane, for the same line, while the view under the
// head splits into columns.

import type { Attachment } from 'svelte/attachments';

/** The attribute a pane carries while a scroller in it is scrolled. */
export const SCROLLED = 'data-scrolled';

/** The scrollers of each pane that are away from their top: one is enough for the line. */
const away = new WeakMap<Element, Set<Element>>();

function mark(pane: Element, el: Element, scrolled: boolean): void {
  let set = away.get(pane);
  if (scrolled) {
    if (!set) away.set(pane, (set = new Set()));
    set.add(el);
  } else set?.delete(el);
  pane.toggleAttribute(SCROLLED, (set?.size ?? 0) > 0);
}

/**
 * On a scroller: its pane (the closest `[data-pane]`) carries `data-scrolled` while the scroller's
 * top is out of view. A scroller outside any pane does nothing.
 */
export const scrollEdge: Attachment<HTMLElement> = (el) => {
  const pane = el.closest('[data-pane]');
  if (!pane) return;
  const look = () => mark(pane, el, el.scrollTop > 0);
  look();
  el.addEventListener('scroll', look, { passive: true });
  return () => {
    el.removeEventListener('scroll', look);
    mark(pane, el, false);
  };
};
