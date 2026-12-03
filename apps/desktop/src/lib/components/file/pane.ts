// A file's tab is a pane (`data-pane`, ../ui/scrollEdge.ts): a line at its head's foot closes what
// stands under the head. Its views tell the pane by two attachments. `keepsLine` while the view
// stands in columns under the head (a document's outline, a book's contents, an archive's tree, the
// bytes' inspector, the two sides of a diff or of Compare), so their split meets the line; and while
// a frame shows a page that scrolls where the app cannot see it (a PDF, an HTML page, a book), as the
// browser's bar keeps its line over a page. `scrollsUnder` while anything under the head is
// scrolled away from its top, the views other parts of the app draw too (a diff, a file's history).
// So no split begins, and nothing that scrolls is cut, in empty space.

import type { Attachment } from 'svelte/attachments';
import { scrollEdge } from '$lib/components/ui';

/** The attribute a pane carries while its head keeps its line (styles/theme.css). */
export const SPLIT = 'data-split';

/** The elements of each pane its head keeps its line for: one is enough. */
const keeping = new WeakMap<Element, Set<Element>>();

/**
 * On what stands only while the head keeps its line (a side list, the other side, a frame): the
 * closest `[data-pane]` carries `data-split` while it stands. Outside any pane it does nothing.
 */
export const keepsLine: Attachment<HTMLElement> = (el) => {
  const pane = el.closest('[data-pane]');
  if (!pane) return;
  let set = keeping.get(pane);
  if (!set) keeping.set(pane, (set = new Set()));
  set.add(el);
  pane.setAttribute(SPLIT, '');
  return () => {
    set.delete(el);
    if (set.size === 0) pane.removeAttribute(SPLIT);
  };
};

/**
 * On what holds a pane's views: each element in it that scrolls is given to `scrollEdge` as it
 * first scrolls, so the pane's head shows its line while any of them is away from its top; one
 * that leaves the page takes its part of the line with it.
 */
export const scrollsUnder: Attachment<HTMLElement> = (el) => {
  const ends = new Map<Element, () => void>();
  const prune = () => {
    for (const [scroller, end] of ends)
      if (!el.contains(scroller)) {
        end();
        ends.delete(scroller);
      }
  };
  const onscroll = (event: Event) => {
    const scroller = event.target;
    if (!(scroller instanceof HTMLElement) || ends.has(scroller)) return;
    const end = scrollEdge(scroller);
    if (end) ends.set(scroller, end);
  };
  // A scroller removed while away from its top would hold the line: it is let go as it leaves.
  const gone = new MutationObserver(() => {
    if (ends.size > 0) prune();
  });
  gone.observe(el, { childList: true, subtree: true });
  el.addEventListener('scroll', onscroll, { capture: true, passive: true });
  return () => {
    el.removeEventListener('scroll', onscroll, { capture: true });
    gone.disconnect();
    for (const end of ends.values()) end();
    ends.clear();
  };
};
