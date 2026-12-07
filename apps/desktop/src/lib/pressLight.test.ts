// The arithmetic of a press: the rubber band's pull, the room before what clips and beside other
// controls, the give and the spring past its size, the edges and the transform that puts them there,
// where the light stands, how round it is and how it thins out off the plate, the bloom as it is let
// go, when the press is let go, the springs.

import { describe, expect, it } from 'vitest';
import {
  advance,
  atRest,
  BACK,
  besideReach,
  BLOOM_MS,
  bloomAt,
  bloomOf,
  edgesOf,
  GIVE,
  GIVE_PX,
  giveOf,
  HELD,
  KINDS,
  LET_GO,
  LIGHT,
  lightAt,
  lightOf,
  nearOf,
  ON,
  OVER_PX,
  overOf,
  pastCancel,
  POP,
  POP_KICK,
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
      // An edge reaches out less than its whole reach and its give (as it springs back past its size),
      // however far it is pulled.
      const give = [GIVE_PX[1], GIVE_PX[1]] as const;
      for (const g of [1, -1])
        for (const [ex, ey] of [
          [kind.reach[0], 0],
          [-kind.reach[0], 0],
          [0, kind.reach[1]],
          [0, -kind.reach[1]],
        ] as const)
          expect(edgesOf(ex, ey, g, give, roomIn(BOX, [], beside))).toEqual(edgesOf(ex, ey, g, give, OPEN));
    }
  });
});

describe('the give of a plate held', () => {
  it('is the kind’s share of its size, half on each side', () => {
    const [across, down] = giveOf({ width: 100, height: 40 }, KINDS.button);
    expect(across).toBeCloseTo(1.75, 10);
    expect(down).toBeCloseTo(0.7, 10);
  });

  it('is a little at least on a small button, and not much on a long row', () => {
    expect(giveOf({ width: 24, height: 24 }, KINDS.button)).toEqual([GIVE_PX[0], GIVE_PX[0]]);
    expect(giveOf({ width: 600, height: 28 }, KINDS.row)).toEqual([GIVE_PX[1], GIVE_PX[0]]);
  });

  it('is a few hundredths of its size for every kind', () => {
    for (const kind of Object.values(KINDS)) {
      expect(kind.give).toBeGreaterThanOrEqual(0.02);
      expect(kind.give).toBeLessThanOrEqual(0.04);
    }
  });
});

describe('the edges of a plate held', () => {
  const give = [2, 0.5] as const;

  it('go in evenly while the pointer is in the middle, and nowhere at rest', () => {
    expect(edgesOf(0, 0, 1, give, OPEN)).toEqual({ left: -2, right: -2, top: -0.5, bottom: -0.5 });
    expect(edgesOf(0, 0, 0, give, OPEN)).toEqual({ left: 0, right: 0, top: 0, bottom: 0 });
  });

  it('go out past the plate’s size by its spring past it, as far on a small plate as on a long one', () => {
    const edges = edgesOf(0, 0, 0, give, OPEN, 1, [1.5, 1.2]);
    expect(edges.left).toBeCloseTo(1.5, 10);
    expect(edges.top).toBeCloseTo(1.2, 10);
    // Still giving as it springs out: the two add up.
    expect(edgesOf(0, 0, 0.5, give, OPEN, 0.5, [1.5, 1.2]).left).toBeCloseTo(-0.25, 10);
  });

  it('reach out on the pointer’s side, the far one only given, the other axis giving a little', () => {
    const edges = edgesOf(4, 0, 1, give, OPEN);
    expect(edges.right).toBeCloseTo(2, 10);
    expect(edges.left).toBeCloseTo(-2, 10);
    expect(edges.top).toBeCloseTo(-0.5 - 0.5, 10);
    expect(edges.bottom).toBeCloseTo(-1, 10);
  });

  it('never pass their room', () => {
    const edges = edgesOf(-4, 2, -1, give, { left: 2, top: 0, right: 0, bottom: 1 });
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

describe('how round the light is', () => {
  it('is the kind’s on a plate as long as it, and a little more than a small button', () => {
    expect(lightOf({ width: 220, height: 30 }, KINDS.row)).toBe(KINDS.row.light);
    expect(lightOf({ width: 320, height: 32 }, KINDS.ink)).toBe(KINDS.ink.light);
    expect(lightOf({ width: 32, height: 32 }, KINDS.button)).toBe(40);
    expect(lightOf({ width: 120, height: 28 }, KINDS.button)).toBe(KINDS.button.light);
  });

  it('has a wide, soft core on the main button, a narrower one elsewhere', () => {
    expect(KINDS.ink.core).toBeGreaterThanOrEqual(0.45);
    for (const kind of [KINDS.row, KINDS.tab, KINDS.button]) expect(kind.core).toBeLessThan(KINDS.ink.core);
  });
});

describe('the light dragged off the plate', () => {
  it('is whole on the plate, thins out off it, and is gone at the cancel distance', () => {
    expect(nearOf(BOX, 200, 65, 56)).toBe(1);
    expect(nearOf(BOX, 300, 65, 56)).toBe(1);
    const half = nearOf(BOX, 300 + 28, 65, 56);
    expect(half).toBeGreaterThan(0.1);
    expect(half).toBeLessThan(0.5);
    expect(nearOf(BOX, 300 + 56, 65, 56)).toBe(0);
    expect(nearOf(BOX, 300 + 200, 65, 56)).toBe(0);
    // It thins out as the pointer goes, never back up.
    let last = 1;
    for (let d = 0; d <= 56; d += 4) {
      const n = nearOf(BOX, 200, 80 + d, 56);
      expect(n).toBeLessThanOrEqual(last);
      last = n;
    }
  });
});

describe('the bloom', () => {
  it('starts as round as the core of the light and ends past the plate’s farthest corner', () => {
    const [from, to] = bloomOf({ width: 200, height: 30 }, 50, 15, KINDS.row);
    expect(from).toBeCloseTo(KINDS.row.light * KINDS.row.core, 10);
    expect(to).toBeGreaterThan(Math.hypot(150, 15));
    // A small plate: it still spreads.
    const [small, end] = bloomOf({ width: 24, height: 24 }, 12, 12, KINDS.button);
    expect(end).toBeGreaterThan(small);
  });

  it('comes up in its first moments, without a jump, then fades as it spreads', () => {
    expect(bloomAt(0)).toEqual([0, 0]);
    const at = (t: number) => bloomAt(t) ?? [NaN, NaN];
    expect(at(BLOOM_MS * 0.06)[0]).toBeGreaterThan(0.5);
    expect(at(BLOOM_MS * 0.12)[0]).toBeCloseTo(1, 10);
    let [strength, spread] = at(BLOOM_MS * 0.12);
    for (let t = BLOOM_MS * 0.2; t < BLOOM_MS; t += BLOOM_MS * 0.1) {
      const [s, r] = at(t);
      expect(s).toBeLessThan(strength);
      expect(r).toBeGreaterThan(spread);
      [strength, spread] = [s, r];
    }
    expect(strength).toBeLessThan(0.02);
  });

  it('is over in its time, and not before it starts', () => {
    expect(bloomAt(BLOOM_MS)).toBeNull();
    expect(bloomAt(-1)).toBeNull();
    expect(BLOOM_MS).toBeGreaterThanOrEqual(250);
    expect(BLOOM_MS).toBeLessThanOrEqual(350);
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

  it('let go, comes back from its give at once, barely past it', () => {
    const { t, most, rested } = settle(BACK, -1, 0);
    expect(rested).toBe(true);
    expect(t).toBeLessThan(0.5);
    expect(most).toBeLessThan(0.03);
  });

  it('springs past its size once: up to its most in about 60 ms, a small swing back, at rest within a second', () => {
    const s = springAt(0);
    s.vel = POP_KICK;
    let [most, at, least, t] = [0, 0, 0, 0];
    for (; t < 1; t += 1 / 240) {
      advance(s, 1 / 240, POP);
      if (s.v > most) [most, at] = [s.v, t];
      least = Math.min(least, s.v);
      if (t > 0.1 && atRest(s)) break;
    }
    expect(most).toBeGreaterThan(0.97);
    expect(most).toBeLessThan(1.03);
    expect(at).toBeGreaterThan(0.045);
    expect(at).toBeLessThan(0.08);
    expect(least).toBeGreaterThan(-0.2);
    expect(atRest(s)).toBe(true);
  });

  it('springs past its size by a px or so at most an edge, whatever the plate’s size', () => {
    expect(overOf({ width: 32, height: 32 })).toEqual([1.28, 1.28]);
    expect(overOf({ width: 600, height: 28 })).toEqual([OVER_PX[1], 1.12]);
    expect(overOf({ width: 12, height: 12 })).toEqual([OVER_PX[0], OVER_PX[0]]);
    expect(OVER_PX[1]).toBeLessThanOrEqual(GIVE_PX[1]);
  });

  it('pressed, gives at once: most of the way in 60 ms, barely past it', () => {
    const s = springAt(0);
    s.to = 1;
    for (let t = 0; t < 0.06; t += 1 / 120) advance(s, 1 / 120, GIVE);
    expect(s.v).toBeGreaterThan(0.85);
    expect(settle(GIVE, 0, 1).most).toBeLessThan(1.03);
  });

  it('the light of a press comes and goes in about the press’s time, without overshoot', () => {
    const s = springAt(0);
    s.to = 1;
    for (let t = 0; t < 0.12; t += 1 / 120) advance(s, 1 / 120, ON);
    expect(s.v).toBeGreaterThan(0.9);
    expect(settle(ON, 0, 1).most).toBeLessThanOrEqual(1.0001);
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
