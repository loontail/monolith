// How wide the composer is: the plates of its row give way in a narrow one, and then say what they
// no longer show in their tooltips.

import { getContext, setContext } from 'svelte';

const KEY = Symbol('composer-width');

/**
 * Under these widths of the room the composer's row leaves Attach, its plates and the context
 * figure (the row less its end, Stop and Send) New chat's start plate says where alone ("main",
 * not "Starts in: main"), then the model plate drops its effort level, then says Ultracode's short
 * name ("Ultra"), and the context figure says its percentage only. Whatever is still too long is cut
 * at its end.
 */
export const NARROW = { start: 500, level: 480, ultracode: 420, context: 380 } as const;

/** The composer gives its plates their room, px. */
export function provideWidth(width: () => number): void {
  setContext(KEY, width);
}

/** The composer's width; a plate outside one is never narrow. */
export function composerWidth(): () => number {
  return getContext<(() => number) | undefined>(KEY) ?? (() => Number.POSITIVE_INFINITY);
}
