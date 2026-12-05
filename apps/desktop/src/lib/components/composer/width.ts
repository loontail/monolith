// How wide the composer is: the plates of the rail under its card give way in a narrow one, and then
// say what they no longer show in their tooltips.

import { getContext, setContext } from 'svelte';

const KEY = Symbol('composer-width');

/**
 * Under these widths of the room the composer's rail leaves its plates and the context figure (the
 * rail less its insets) New chat's start plate says where alone ("main", not "Starts in: main"),
 * then the model plate drops its effort level, then says Ultracode's short name ("Ultra"), and the
 * context figure says its percentage only. Whatever is still too long is cut at its end.
 */
export const NARROW = { start: 470, level: 450, ultracode: 390, context: 350 } as const;

/** The composer gives its plates their room, px. */
export function provideWidth(width: () => number): void {
  setContext(KEY, width);
}

/** The composer's width; a plate outside one is never narrow. */
export function composerWidth(): () => number {
  return getContext<(() => number) | undefined>(KEY) ?? (() => Number.POSITIVE_INFINITY);
}
