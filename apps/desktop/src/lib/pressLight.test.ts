// The arithmetic of a press: how far a plate goes into itself by its size, when the press is let go
// past the cancel distance, how long it is held and stays a layer of its own, and the light under the
// pointer: where it stands, how round it is, its spring.

import { describe, expect, it } from 'vitest';
import { PRESS_IN_MS, PRESS_OUT_MS } from './motion';
import {
  advance,
  atRest,
  KINDS,
  LAYER_MS,
  LIGHT,
  lightAt,
  lightOf,
  LIT_MS,
  pastCancel,
  PRESS_MOST,
  PRESS_MS,
  PRESS_PX,
  scaleOf,
  springAt,
  type Box,
} from './pressLight';

const BOX: Box = { left: 100, top: 50, width: 200, height: 30 };

describe('how far a plate goes into itself', () => {
  /** How far each end of a plate's long side goes in at `scale`, px. */
  const inward = (size: { width: number; height: number }, scale: number) =>
    (Math.max(size.width, size.height) * (1 - scale)) / 2;

  it('is its long side a px and a half in at each end, the short one by the same share', () => {
    for (const size of [
      { width: 232, height: 30 },
      { width: 120, height: 32 },
      { width: 30, height: 600 },
      { width: 1000, height: 28 },
    ]) {
      const s = scaleOf(size);
      expect(inward(size, s)).toBeCloseTo(PRESS_PX, 10);
      expect(s).toBeLessThan(1);
    }
    expect(PRESS_PX).toBe(1.5);
  });

  it('is never more than four hundredths of a small plate', () => {
    expect(PRESS_MOST).toBe(0.04);
    expect(scaleOf({ width: 28, height: 28 })).toBeCloseTo(0.96, 10);
    expect(scaleOf({ width: 24, height: 20 })).toBeCloseTo(0.96, 10);
    // The size where the two meet: 75 px long.
    expect(scaleOf({ width: 75, height: 30 })).toBeCloseTo(0.96, 10);
    expect(scaleOf({ width: 76, height: 30 })).toBeGreaterThan(0.96);
    // A plate of no size yet is a small one.
    expect(scaleOf({ width: 0, height: 0 })).toBeCloseTo(0.96, 10);
  });

  it('goes in less of its size the longer it is, never past its own box', () => {
    let last = 0;
    for (const width of [40, 80, 160, 320, 640, 1280]) {
      const s = scaleOf({ width, height: 30 });
      expect(s).toBeGreaterThan(last);
      expect(s).toBeLessThan(1);
      last = s;
    }
  });
});

describe('how long a press is held, and stays a layer of its own', () => {
  it('is held at least as long as it takes to go in', () => {
    expect(PRESS_MS).toBe(PRESS_IN_MS);
    expect(PRESS_MS).toBe(70);
  });

  it('stays a layer of its own till it is back, and a few frames more', () => {
    expect(LAYER_MS).toBeGreaterThanOrEqual(PRESS_OUT_MS + 2 * 16);
    expect(LAYER_MS).toBeLessThanOrEqual(PRESS_OUT_MS + 100);
  });
});

describe('the cancel distance', () => {
  it('is measured from the plate’s edge, not its middle', () => {
    expect(pastCancel(BOX, 200, 65, 56)).toBe(false);
    expect(pastCancel(BOX, 300 + 56, 65, 56)).toBe(false);
    expect(pastCancel(BOX, 300 + 57, 65, 56)).toBe(true);
    expect(pastCancel(BOX, 200, 50 - 57, 56)).toBe(true);
    // Off a corner: the straight line to it.
    expect(pastCancel(BOX, 300 + 40, 80 + 40, 56)).toBe(true);
    expect(pastCancel(BOX, 300 + 30, 80 + 30, 56)).toBe(false);
  });

  it('is shorter for a button than for a row or a tab', () => {
    expect(KINDS.row.cancel).toBe(56);
    expect(KINDS.tab.cancel).toBe(56);
    expect(KINDS.button.cancel).toBeLessThan(KINDS.row.cancel);
    expect(KINDS.ink.cancel).toBe(KINDS.button.cancel);
  });
});

describe('the light under the pointer', () => {
  it('stands where the pointer is on the plate, px from its corner', () => {
    expect(lightAt(BOX, 160, 60)).toEqual([60, 10]);
  });

  it('stays on the plate, a little past its edge at most', () => {
    expect(lightAt(BOX, 0, 0)).toEqual([-16, -7.5]);
    expect(lightAt(BOX, 900, 900)).toEqual([216, 37.5]);
  });

  it('is the kind’s round on a plate as long as it, and a little more than a small button', () => {
    expect(lightOf({ width: 220, height: 30 }, KINDS.row)).toBe(KINDS.row.light);
    expect(lightOf({ width: 320, height: 32 }, KINDS.ink)).toBe(KINDS.ink.light);
    expect(lightOf({ width: 32, height: 32 }, KINDS.button)).toBe(40);
    expect(lightOf({ width: 120, height: 28 }, KINDS.button)).toBe(KINDS.button.light);
  });

  it('goes a little after the hover’s time once the pointer leaves', () => {
    expect(LIT_MS).toBeGreaterThan(100);
    expect(LIT_MS).toBeLessThan(250);
  });
});

describe('the light’s spring', () => {
  /** Runs a spring at 60 frames a second until it rests, or for 3 s: how long it took, its most. */
  function settle(from: number, to: number) {
    const s = springAt(from);
    s.to = to;
    let most = from;
    let t = 0;
    while (!atRest(s) && t < 3) {
      advance(s, 1 / 60, LIGHT);
      most = Math.max(most, s.v);
      t += 1 / 60;
    }
    return { t, most, rested: atRest(s) };
  }

  it('follows the pointer quickly, without overshoot', () => {
    const { t, most, rested } = settle(0, 100);
    expect(rested).toBe(true);
    expect(t).toBeLessThan(0.5);
    expect(most).toBeLessThanOrEqual(100.01);
  });

  it('is not thrown off by a long frame', () => {
    const s = springAt(0);
    s.to = 100;
    advance(s, 0.5, LIGHT);
    expect(Number.isFinite(s.v)).toBe(true);
    expect(Math.abs(s.v - 100)).toBeLessThan(1);
  });
});
