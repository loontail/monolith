// How far a chip's name gives way: down to its first characters.

import type { Attachment } from 'svelte/attachments';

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
