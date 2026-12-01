// Whether a chip's name shows less than it holds: a chip that gives
// way in a narrow row, or whose name is longer than its room, keeps the name in its tooltip. And how
// far a name gives way: down to its first characters.

import type { Attachment } from 'svelte/attachments';

export class Cut {
  /** The element shows less than its text. */
  value = $state(false);

  /** `{@attach cut.attach}` on the element that truncates. */
  readonly attach: Attachment<HTMLElement> = (el) => {
    const look = () => {
      this.value = el.scrollWidth > el.clientWidth;
    };
    look();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  };
}

/** A name that gives way keeps this many characters, or all of a shorter one. */
const KEEP = 6;

/**
 * `{@attach keepFirst(text)}` on a name that truncates, in a grid column of
 * `minmax(var(--keep), max-content)`: the least that column takes is the name's first characters.
 */
export function keepFirst(text: string): Attachment<HTMLElement> {
  return (name) => {
    void text;
    const look = () =>
      name.parentElement?.style.setProperty('--keep', `min(${KEEP}ch, ${name.scrollWidth}px)`);
    look();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(look);
    watch.observe(name);
    return () => watch.disconnect();
  };
}
