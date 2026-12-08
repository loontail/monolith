// Less motion reaches what runs outside the stylesheet: Svelte's transitions and scrolling. The times
// are the stylesheet's.

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  bezier,
  ease,
  EASE,
  easeAway,
  easeExit,
  EASE_EXIT,
  inMs,
  moveMs,
  outMs,
  panelMs,
  panelOutMs,
  PRESS_IN_MS,
  PRESS_OUT_MS,
  scrollBehavior,
} from './motion';

const preference = vi.hoisted(() => ({ current: false }));
vi.mock('svelte/motion', () => ({ prefersReducedMotion: preference }));

/** A motion token of styles/tokens.css, ms. */
const token = (name: string): number => {
  const sheet = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
  return Number(new RegExp(`--motion-${name}: (\\d+)ms;`, 'u').exec(sheet)?.[1]);
};

describe('motion', () => {
  it('takes 120 ms to come and 90 to go, the right column 240', () => {
    preference.current = false;
    expect([inMs(), outMs(), moveMs(), panelMs(), panelOutMs(), scrollBehavior()]).toEqual([
      120,
      90,
      180,
      240,
      180,
      'smooth',
    ]);
  });

  it('takes the stylesheet’s times: what comes, goes, moves, the column that floats, a press', () => {
    preference.current = false;
    expect(inMs()).toBe(token('enter'));
    expect(outMs()).toBe(token('exit'));
    expect(moveMs()).toBe(token('move'));
    expect(panelOutMs()).toBe((token('panel') * 3) / 4);
    expect(PRESS_IN_MS).toBe(token('press-in'));
    expect(PRESS_OUT_MS).toBe(token('press-out'));
    // A press goes in quicker than it comes back; its colours come at once.
    expect(PRESS_IN_MS).toBeLessThan(PRESS_OUT_MS);
    expect(token('press')).toBe(0);
  });

  it('ends at once for a user who prefers less, from the next time something moves', () => {
    preference.current = true;
    expect([inMs(), outMs(), moveMs(), panelMs(), panelOutMs(), scrollBehavior()]).toEqual([
      0,
      0,
      0,
      0,
      0,
      'instant',
    ]);
  });

  it('repeats the stylesheet’s times and curves', () => {
    preference.current = false;
    const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
    const token = (name: string) => new RegExp(`--${name}: ([^;]+);`, 'u').exec(tokens)?.[1];
    expect([
      token('motion-enter'),
      token('motion-exit'),
      token('motion-move'),
      token('motion-panel'),
    ]).toEqual([`${inMs()}ms`, `${outMs()}ms`, `${moveMs()}ms`, `${panelMs()}ms`]);
    expect([token('ease'), token('ease-exit')]).toEqual([EASE, EASE_EXIT]);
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
