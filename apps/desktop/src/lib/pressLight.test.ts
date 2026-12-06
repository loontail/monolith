// The arithmetic of a press: the rubber band's pull, the room before what clips and beside other
// controls, the edges and the transform that puts them there, where the light stands, when the press
// is let go, the springs.

import { describe, expect, it } from 'vitest';
import {
  advance,
  atRest,
  besideReach,
  edgesOf,
  HELD,
  KINDS,
  LET_GO,
  LIGHT,
  lightAt,
  pastCancel,
  pull,
  roomIn,
  springAt,
  transformOf,
  type Box,
  type Sides,
} from './pressLight';

const BOX: Box = { left: 100, top: 50, width: 200, height: 30 };
const OPEN: Sides = { left: Infinity, top: Infinity, right: Infinity, bottom: Infinity };
const NONE = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };

describe('the pull toward the pointer', () => {
  it('is none in the middle, three tenths of the reach at the edge, and as far the other way', () => {
    expect(pull(0, 100, 5)).toBe(0);
    expect(pull(100, 100, 5)).toBeCloseTo(1.5, 10);
    expect(pull(-100, 100, 5)).toBeCloseTo(-1.5, 10);
    expect(pull(50, 100, 5)).toBeCloseTo(0.75, 10);
  });

  it('outside the plate grows ever more slowly toward the whole reach, never reaching it', () => {
    const reach = 5;
    let before = pull(100, 100, reach);
    let step = Infinity;
    for (const out of [10, 20, 40, 80, 160, 320]) {
      const now = pull(100 + out, 100, reach);
      expect(now).toBeGreaterThan(before);
      expect(now - before).toBeLessThan(step * 2);
      expect(now).toBeLessThan(reach);
      step = now - before;
      before = now;
    }
    expect(pull(100 + 1e6, 100, reach)).toBeCloseTo(reach, 3);
  });

  it('is none without a reach or a size', () => {
    expect(pull(80, 100, 0)).toBe(0);
    expect(pull(80, 0, 5)).toBe(0);
  });
});

describe('the room before what clips', () => {
  it('is unbounded with nothing that clips', () => {
    expect(roomIn(BOX, [])).toEqual(OPEN);
  });

  it('is the distance to the nearest edge of every ancestor that clips, per axis, whole px', () => {
    const list = { left: 96.4, top: 20, right: 303.9, bottom: 400 };
    const strip = { ...NONE, top: 46, bottom: 90 };
    expect(roomIn(BOX, [list, strip])).toEqual({ left: 3, top: 4, right: 3, bottom: 10 });
  });

  it('is never under 0, where the plate stands past the edge already', () => {
    expect(roomIn(BOX, [{ left: 120, top: 0, right: 280, bottom: 70 }])).toEqual({
      left: 0,
      top: 50,
      right: 0,
      bottom: 0,
    });
  });
});

describe('the room beside other controls', () => {
  it('is half the gap to the nearest control on each side, whole px', () => {
    const beside = [
      // 4 px to its left, 2 to its right (sharing 20 px down its side), another one further on.
      { left: 60, top: 50, width: 36, height: 30 },
      { left: 302, top: 56, width: 40, height: 20 },
      { left: 310, top: 50, width: 40, height: 30 },
      // 6 px above, 7 below.
      { left: 100, top: 20, width: 200, height: 24 },
      { left: 120, top: 87, width: 30, height: 20 },
    ];
    expect(roomIn(BOX, [], beside)).toEqual({ left: 2, top: 3, right: 1, bottom: 3 });
  });

  it('is none toward a control it touches (rows flush in a list) or runs into by less than a px', () => {
    const above = { left: 100, top: 20, width: 200, height: 30 };
    const below = { left: 100, top: 79.6, width: 200, height: 30 };
    expect(roomIn(BOX, [], [above, below])).toEqual({ left: Infinity, top: 0, right: Infinity, bottom: 0 });
  });

  it('is the room before what clips, where that is less than halfway', () => {
    const list = { ...NONE, left: 99, right: 400 };
    const right = { left: 310, top: 50, width: 40, height: 30 };
    expect(roomIn(BOX, [list], [right])).toEqual({ left: 1, top: Infinity, right: 5, bottom: Infinity });
  });

  it('is not bounded by a control off a corner, nor by one over the plate', () => {
    const beside = [
      { left: 301, top: 81, width: 20, height: 20 },
      // Sharing half a px down its side: off its corner still.
      { left: 302, top: 79.5, width: 20, height: 20 },
      { left: 280, top: 55, width: 40, height: 20 },
    ];
    expect(roomIn(BOX, [], beside)).toEqual(OPEN);
  });

  it('is not bounded by a control as far as `besideReach` or further: the press looks no further', () => {
    for (const kind of Object.values(KINDS)) {
      const [across, down] = besideReach(kind);
      const beside = [
        { left: 300 + across, top: 50, width: 20, height: 30 },
        { left: 100 - across - 20, top: 50, width: 20, height: 30 },
        { left: 100, top: 80 + down, width: 200, height: 20 },
        { left: 100, top: 50 - down - 20, width: 200, height: 20 },
      ];
      // An edge reaches out less than its growth and its whole reach, however far it is pulled.
      for (const [ex, ey] of [
        [kind.reach[0], 0],
        [-kind.reach[0], 0],
        [0, kind.reach[1]],
        [0, -kind.reach[1]],
      ] as const)
        expect(edgesOf(ex, ey, 1, kind, roomIn(BOX, [], beside))).toEqual(edgesOf(ex, ey, 1, kind, OPEN));
    }
  });
});

describe('the edges of a plate held', () => {
  const kind = KINDS.row;

  it('grow evenly while the pointer is in the middle', () => {
    const edges = edgesOf(0, 0, 1, kind, OPEN);
    expect(edges).toEqual({ left: 1.5, right: 1.5, top: 0.75, bottom: 0.75 });
  });

  it('reach out on the pointer’s side, the far one only grown, the other axis giving a little', () => {
    const edges = edgesOf(4, 0, 1, kind, OPEN);
    expect(edges.right).toBeCloseTo(5.5, 10);
    expect(edges.left).toBeCloseTo(1.5, 10);
    expect(edges.top).toBeCloseTo(0.75 - 0.5, 10);
    expect(edges.bottom).toBeCloseTo(0.25, 10);
  });

  it('never pass their room', () => {
    const edges = edgesOf(-4, 2, 1, kind, { left: 2, top: 0, right: 0, bottom: 1 });
    expect(edges.left).toBe(2);
    expect(edges.right).toBe(0);
    expect(edges.top).toBe(0);
    expect(edges.bottom).toBe(1);
  });
});

describe('the transform of a plate held', () => {
  /** Where a point of the box goes, `transform` on it with its origin at `origin`. */
  function moved(transform: string, origin: readonly [number, number], x: number, y: number) {
    const [tx, ty, sx, sy] = (transform.match(/-?[\d.]+/g) ?? []).map(Number) as [
      number,
      number,
      number,
      number,
    ];
    return [origin[0] + sx * (x - origin[0]) + tx, origin[1] + sy * (y - origin[1]) + ty];
  }

  it('puts each edge where the edges say, about the middle or any other origin', () => {
    const edges: Sides = { left: 2, top: 0.5, right: 5, bottom: 1 };
    for (const origin of [
      [100, 15],
      [0, 0],
      [37, 4],
    ] as const) {
      const t = transformOf(BOX, edges, origin);
      const [left, top] = moved(t, origin, 0, 0);
      const [right, bottom] = moved(t, origin, BOX.width, BOX.height);
      expect(left).toBeCloseTo(-2, 1);
      expect(top).toBeCloseTo(-0.5, 1);
      expect(right).toBeCloseTo(BOX.width + 5, 1);
      expect(bottom).toBeCloseTo(BOX.height + 1, 1);
    }
  });

  it('is none at all with no edge moved', () => {
    expect(transformOf(BOX, { left: 0, top: 0, right: 0, bottom: 0 }, [100, 15])).toBe(
      'translate(0.00px, 0.00px) scale(1.0000, 1.0000)',
    );
  });
});

describe('the light', () => {
  it('stands where the pointer is on the plate, px from its corner', () => {
    expect(lightAt(BOX, 160, 60)).toEqual([60, 10]);
  });

  it('stays on the plate, a little past its edge at most', () => {
    expect(lightAt(BOX, 0, 0)).toEqual([-16, -7.5]);
    expect(lightAt(BOX, 900, 900)).toEqual([216, 37.5]);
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
});

describe('the springs', () => {
  /** Runs a spring at 60 frames a second until it rests, or for 3 s: how long it took, its most. */
  function settle(shape: typeof HELD, from: number, to: number) {
    const s = springAt(from);
    s.to = to;
    let most = from;
    let t = 0;
    while (!atRest(s) && t < 3) {
      advance(s, 1 / 60, shape);
      most = Math.max(most, s.v);
      t += 1 / 60;
    }
    return { t, most, rested: atRest(s), v: s.v };
  }

  it('let go, bounces back past its place a little, and rests within a second', () => {
    const { t, most, rested } = settle(LET_GO, -4, 0);
    expect(rested).toBe(true);
    expect(t).toBeLessThan(1);
    expect(most).toBeGreaterThan(0.2);
    expect(most).toBeLessThan(1.6);
  });

  it('held, follows briskly with little wobble', () => {
    const { t, most, rested } = settle(HELD, 0, 4);
    expect(rested).toBe(true);
    expect(t).toBeLessThan(0.6);
    expect(most).toBeLessThan(4.2);
  });

  it('the light follows quicker still, without overshoot', () => {
    const { t, most, rested } = settle(LIGHT, 0, 100);
    expect(rested).toBe(true);
    expect(t).toBeLessThan(0.5);
    expect(most).toBeLessThanOrEqual(100.01);
  });

  it('a long frame does not throw a stiff spring off', () => {
    const s = springAt(0);
    s.to = 100;
    advance(s, 0.5, LIGHT);
    expect(Number.isFinite(s.v)).toBe(true);
    expect(Math.abs(s.v - 100)).toBeLessThan(1);
  });
});
