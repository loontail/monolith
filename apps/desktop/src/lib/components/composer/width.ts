// How wide the composer is: the plates of its row give way in a narrow one, and then say what they
// no longer show in their tooltips. And where its field is: a plate's menu opens over the field or
// under the plate, at the plate's left, never over the field.

import { getContext, setContext } from 'svelte';

const KEY = Symbol('composer-width');

/**
 * Under these widths of the composer's content the model plate drops its effort level, the
 * Ultracode switch is its ring only, the context figure its percentage only, and New chat's account
 * its avatar only. Whatever is still too long is cut at its end.
 */
export const NARROW = { level: 480, ultracode: 420, context: 380, account: 640 } as const;

/** The composer gives its plates its width, px. */
export function provideWidth(width: () => number): void {
  setContext(KEY, width);
}

/** The composer's width; a plate outside one is never narrow. */
export function composerWidth(): () => number {
  return getContext<(() => number) | undefined>(KEY) ?? (() => Number.POSITIVE_INFINITY);
}

const FIELD = Symbol('composer-field');

/** The composer gives its plates its field. */
export function provideField(field: () => HTMLElement | null): void {
  setContext(FIELD, field);
}

/**
 * The box a plate's menu opens beside: from the top of the composer's field to the bottom of the
 * plate, as wide as the plate. Upwards the menu stands over the field, downwards under the plate.
 * Without a composer around it: none (the plate's own).
 */
export function besideField(): (plate: HTMLElement | null) => (() => DOMRect) | undefined {
  const field = getContext<(() => HTMLElement | null) | undefined>(FIELD) ?? (() => null);
  return (plate) => {
    const box = field();
    if (!box || !plate) return undefined;
    return () => {
      const [over, at] = [box.getBoundingClientRect(), plate.getBoundingClientRect()];
      return new DOMRect(at.left, over.top, at.width, at.bottom - over.top);
    };
  };
}
