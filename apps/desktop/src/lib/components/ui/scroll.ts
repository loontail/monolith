// A region that scrolls is reached by the keys (WCAG 2.1.1, axe `scrollable-region-focusable`): while
// it holds more than it shows it is a tab stop, so the arrows scroll what has no control in it (a
// list of what a folder runs, a long line of a diff, code). Its size and its children's are
// followed, and so is the text inside them (a code block whose line grows keeps its size and its
// children), once a frame at most, and the fonts as they arrive; a tab stop it did not set is left
// alone.

import type { Attachment } from 'svelte/attachments';

/** `{@attach scrollStop}` on the element that scrolls. */
export const scrollStop: Attachment<HTMLElement> = (el) => {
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
  /** A change deeper inside: looked at with the next frame, however many came. */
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
  const kids = new MutationObserver((records) => {
    if (records.some((r) => r.target === el && r.type === 'childList')) follow();
    else soon();
  });
  kids.observe(el, { childList: true, subtree: true, characterData: true });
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
};
