// Less motion reaches what runs outside the stylesheet: Svelte's transitions and scrolling.

import { describe, expect, it, vi } from 'vitest';
import { bezier, ease, easeExit, inMs, moveMs, outMs, panelOutMs, scrollBehavior } from './motion';

const preference = vi.hoisted(() => ({ current: false }));
vi.mock('svelte/motion', () => ({ prefersReducedMotion: preference }));

describe('motion', () => {
  it('takes 180 ms to come and 120 to go', () => {
    preference.current = false;
    expect([inMs(), outMs(), moveMs(), panelOutMs(), scrollBehavior()]).toEqual([
      180,
      120,
      180,
      180,
      'smooth',
    ]);
  });

  it('ends at once for a user who prefers less, from the next time something moves', () => {
    preference.current = true;
    expect([inMs(), outMs(), moveMs(), panelOutMs(), scrollBehavior()]).toEqual([0, 0, 0, 0, 'instant']);
  });

  it('follows a CSS curve from its start to its end', () => {
    const line = bezier(0, 0, 1, 1);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) expect(line(t)).toBeCloseTo(t, 6);
    // What comes is most of the way there early, what goes has hardly left.
    expect(ease(0.5)).toBeGreaterThan(0.85);
    expect(easeExit(0.5)).toBeCloseTo(0.32, 1);
    expect([ease(0), ease(1), easeExit(0), easeExit(1)]).toEqual([0, 1, 0, 1]);
  });
});
