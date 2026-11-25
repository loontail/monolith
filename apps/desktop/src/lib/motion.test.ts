// Less motion reaches what runs outside the stylesheet: Svelte's transitions and scrolling.

import { describe, expect, it, vi } from 'vitest';
import { inMs, outMs, scrollBehavior } from './motion';

const preference = vi.hoisted(() => ({ current: false }));
vi.mock('svelte/motion', () => ({ prefersReducedMotion: preference }));

describe('motion', () => {
  it('takes 120 ms to come and 80 to go', () => {
    preference.current = false;
    expect([inMs(), outMs(), scrollBehavior()]).toEqual([120, 80, 'smooth']);
  });

  it('ends at once for a user who prefers less, from the next time something moves', () => {
    preference.current = true;
    expect([inMs(), outMs(), scrollBehavior()]).toEqual([0, 0, 'instant']);
  });
});
