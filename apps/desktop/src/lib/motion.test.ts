// Less motion reaches what runs outside the stylesheet: Svelte's transitions and scrolling.

import { describe, expect, it, vi } from 'vitest';
import { bezier, ease, easeAway, easeExit, inMs, moveMs, outMs, panelOutMs, scrollBehavior } from './motion';

const preference = vi.hoisted(() => ({ current: false }));
vi.mock('svelte/motion', () => ({ prefersReducedMotion: preference }));

describe('motion', () => {
  it('takes 120 ms to come and 90 to go', () => {
    preference.current = false;
    expect([inMs(), outMs(), moveMs(), panelOutMs(), scrollBehavior()]).toEqual([
      120,
      90,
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
    // What moves into place is most of the way there early; what fades out has half gone by its
    // first frame (a fifth of its 90 ms), never hanging there first; what slides away has hardly left.
    expect(ease(0.5)).toBeGreaterThan(0.85);
    expect(easeExit(0.2)).toBeGreaterThan(0.45);
    expect(easeExit(0.5)).toBeCloseTo(0.84, 1);
    expect(easeAway(0.5)).toBeCloseTo(0.32, 1);
    for (const curve of [ease, easeExit, easeAway]) expect([curve(0), curve(1)]).toEqual([0, 1]);
  });
});
