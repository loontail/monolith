// What scrolls under a pane's head ends on a line, not in empty space. A pane is the element that
// carries `data-pane` (the right panel, a column of the Git tab, a file's tab, the terminal), its
// head a `Bar` (`data-pane-head`). While a scroller of the pane is scrolled away from its top, the
// pane carries `data-scrolled`, and styles/theme.css draws a 1 px line at the head's foot; at the
// top it goes. Its owner sets `data-split` on the pane, for the same line, while the view under the
// head splits into columns.

import type { Attachment } from 'svelte/attachments';
import { placeFrost } from '$lib/frost';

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

/** The attribute a scroller carries while it is scrolled sideways, away from its start. */
export const SCROLLED_X = 'data-scrolled-x';

/** The gutters of a scroller: the editor's, and the numbers of a viewer's or a card's lines. */
const GUTTERS = ':scope > .cm-gutters, [data-gutter]';

/**
 * On a scroller: it carries `data-scrolled-x` while it is scrolled sideways away from its start, so
 * a gutter at its start (the numbers of the lines, `data-gutter`) hides what passes under it only
 * then (theme.css): clear, it is nothing to paint again for every frame of a scroll down. Meanwhile
 * its gutters, which move with their rows, are placed on the window (lib/frost.ts), so their frost
 * stands where the pane's does: at the frame after it or a scroller round it scrolls, its size
 * changes or its rows do.
 */
export const sideScroll: Attachment<HTMLElement> = (el) => {
  const doc = el.ownerDocument;
  const view = doc.defaultView;
  let frame = 0;
  const place = () => {
    frame = 0;
    for (const gutter of el.querySelectorAll<HTMLElement>(GUTTERS)) placeFrost(gutter);
  };
  const soon = () => {
    if (!frame && view) frame = view.requestAnimationFrame(place);
  };
  const onScroll = (event: Event) => {
    if (event.target === doc || (event.target instanceof Node && event.target.contains(el))) soon();
  };
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(soon);
  const rows = typeof MutationObserver === 'undefined' ? null : new MutationObserver(soon);
  /** Follows the gutters' place while it is scrolled sideways, and stops when it is back. */
  const follow = (away: boolean) => {
    if (away) {
      doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
      sizes?.observe(el);
      rows?.observe(el, { childList: true, subtree: true });
      soon();
      return;
    }
    doc.removeEventListener('scroll', onScroll, { capture: true });
    sizes?.disconnect();
    rows?.disconnect();
    if (frame) view?.cancelAnimationFrame(frame);
    frame = 0;
  };
  // An attribute set to what it is already changes nothing: the styles are read again only when the
  // scroller leaves its start or comes back to it.
  const look = () => {
    const away = el.scrollLeft !== 0;
    if (away !== el.hasAttribute(SCROLLED_X)) {
      el.toggleAttribute(SCROLLED_X, away);
      follow(away);
    }
  };
  look();
  el.addEventListener('scroll', look, { passive: true });
  return () => {
    el.removeEventListener('scroll', look);
    follow(false);
    el.removeAttribute(SCROLLED_X);
  };
};
