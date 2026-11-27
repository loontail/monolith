// How wide the composer is (docs/design/redesign/chat.md 2.9): its chips give way to their icons
// in a narrow one (container queries), and then say their names in their tooltips.

import { getContext, setContext } from 'svelte';

const KEY = Symbol('composer-width');

/**
 * Under these widths of the composer's content a chip shows its icon only, and the context figure
 * its percentage only (it gives way with the first chip).
 */
export const NARROW = { effort: 560, mode: 500, model: 440, account: 640, context: 560 } as const;

/** The composer gives its chips its width, px. */
export function provideWidth(width: () => number): void {
  setContext(KEY, width);
}

/** The composer's width; a chip outside one is never narrow. */
export function composerWidth(): () => number {
  return getContext<(() => number) | undefined>(KEY) ?? (() => Number.POSITIVE_INFINITY);
}
