// A region that scrolls is reached by the keys (WCAG 2.1.1, axe `scrollable-region-focusable`): while
// it holds more than it shows it is a tab stop, so the arrows scroll what has no control in it (a
// list of what a folder runs, a long line of a diff, code). Its size and its children's are
// followed, and the fonts as they arrive; a tab stop it did not set is left alone while it stands (a
// focus given for once, `focusInstead`), and looked at again when it goes. A code block's text grows
// inside a child of the same size (`textScrollStop`): there the text is followed too, once a frame at
// most. Long lists do not pay for that.

import type { Attachment } from 'svelte/attachments';

function stop(el: HTMLElement, text: boolean): () => void {
  let ours = false;
  let frame: number | null = null;
  const look = () => {
    const over = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
    if (over && !el.hasAttribute('tabindex')) {
      el.tabIndex = 0;
      ours = true;
    } else if (!over && ours) {
      el.removeAttribute('tabindex');
      ours = false;
    }
  };
  /** Looked at with the next frame, however many changes came. */
  const soon = () => {
    if (frame === null)
      frame = requestAnimationFrame(() => {
        frame = null;
        look();
      });
  };
  const sizes = new ResizeObserver(look);
  const follow = () => {
    sizes.disconnect();
    sizes.observe(el);
    for (const child of el.children) sizes.observe(child);
    look();
  };
  // The region's own children and a tab index that goes are followed at once, what changes deeper
  // once a frame. A tab index that is set changes nothing to look at (its own one least of all).
  const kids = new MutationObserver((records) => {
    let deep = false;
    for (const r of records) {
      if (r.target !== el) deep = true;
      else if (r.type === 'childList' || !el.hasAttribute('tabindex')) return follow();
    }
    if (deep) soon();
  });
  const own: MutationObserverInit = { childList: true, attributes: true, attributeFilter: ['tabindex'] };
  kids.observe(el, text ? { ...own, subtree: true, characterData: true } : own);
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  fonts?.addEventListener?.('loadingdone', soon);
  follow();
  return () => {
    kids.disconnect();
    sizes.disconnect();
    fonts?.removeEventListener?.('loadingdone', soon);
    if (frame !== null) cancelAnimationFrame(frame);
    if (ours) el.removeAttribute('tabindex');
  };
}

/** `{@attach scrollStop}` on the element that scrolls. */
export const scrollStop: Attachment<HTMLElement> = (el) => stop(el, false);

/** `{@attach textScrollStop}` on one whose text changes inside its children (a code block). */
export const textScrollStop: Attachment<HTMLElement> = (el) => stop(el, true);
