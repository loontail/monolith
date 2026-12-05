// A scroller inside a section of rows fades out where it has more to show: at its top while rows
// scrolled away above it (under the section's head), at its foot while more are below. It carries
// `data-fade`, and `data-more-above` and `data-more-below` while those hold; styles/theme.css draws
// the fades. At an end there is none: the last row stands 2 px over the section's foot, which says it
// is the end. It looks again as it scrolls and as it or its rows change their size (rows that come
// later).

import type { Attachment } from 'svelte/attachments';

export const FADE = 'data-fade';
export const MORE_ABOVE = 'data-more-above';
export const MORE_BELOW = 'data-more-below';

/** Whether a scroller has more above what shows, and more below it. */
export function moreOf(top: number, seen: number, whole: number): { above: boolean; below: boolean } {
  return { above: top > 0, below: top + seen < whole - 1 };
}

/** On a scroller: its fades, while it has more past an end. */
export const scrollFade: Attachment<HTMLElement> = (el) => {
  el.setAttribute(FADE, '');
  const look = () => {
    const more = moreOf(el.scrollTop, el.clientHeight, el.scrollHeight);
    el.toggleAttribute(MORE_ABOVE, more.above);
    el.toggleAttribute(MORE_BELOW, more.below);
  };
  look();
  el.addEventListener('scroll', look, { passive: true });
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
  const watch = () => {
    sizes?.disconnect();
    sizes?.observe(el);
    for (const kid of el.children) sizes?.observe(kid);
  };
  watch();
  const kids =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => {
          watch();
          look();
        });
  kids?.observe(el, { childList: true });
  return () => {
    el.removeEventListener('scroll', look);
    sizes?.disconnect();
    kids?.disconnect();
    el.removeAttribute(FADE);
    el.removeAttribute(MORE_ABOVE);
    el.removeAttribute(MORE_BELOW);
  };
};
