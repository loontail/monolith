// The field of signs behind New chat: lines of code laid out by a seed, faint at rest, lit, changed
// and parted near the pointer with a trail that fades, and clear in the hole the page's words stand in.

import { describe, expect, it } from 'vitest';
import { CELL, Field, holeAround, SIGNS } from './glyphs';

interface Drawn {
  sign: number;
  x: number;
  y: number;
  alpha: number;
}

const drawn = (field: Field, t = 20, alpha = 0.075): Drawn[] => {
  const out: Drawn[] = [];
  field.draw((sign, x, y, a) => out.push({ sign, x, y, alpha: a }), t, alpha);
  return out;
};
const made = (w = 600, h = 400): Field => {
  const field = new Field();
  field.resize(w, h);
  return field;
};
/** The cell a point is the centre of, or -1. */
const cellAt = (field: Field, x: number, y: number): number => {
  const [col, row] = [(x - CELL.w / 2) / CELL.w, (y - CELL.h / 2) / CELL.h];
  return Number.isInteger(col) && Number.isInteger(row) ? row * field.cols + col : -1;
};

describe('the field of signs', () => {
  it('lays out the same lines of code for the same size, signs and spaces', () => {
    const [a, b] = [made(), made()];
    expect([a.cols, a.rows]).toEqual([50, 20]);
    expect([...a.cells]).toEqual([...b.cells]);
    const signs = [...a.cells].filter((c) => c < SIGNS.length).length;
    expect(signs).toBeGreaterThan(a.cells.length * 0.2);
    expect(signs).toBeLessThan(a.cells.length * 0.8);
    // A size of the same cells keeps them.
    const kept = a.cells;
    a.resize(598, 395);
    expect(a.cells).toBe(kept);
  });

  it('draws at rest only its signs, faint, each at its cell’s centre', () => {
    const field = made();
    const all = drawn(field);
    expect(all.length).toBe([...field.cells].filter((c) => c < SIGNS.length).length);
    for (const s of all) {
      expect(cellAt(field, s.x, s.y)).toBeGreaterThanOrEqual(0);
      expect(field.cells[cellAt(field, s.x, s.y)]).toBe(s.sign);
      // Faint, a sign now and then brighter: never more than its peak.
      expect(s.alpha).toBeGreaterThan(0);
      expect(s.alpha).toBeLessThanOrEqual(0.075 * 3.3 + 1e-6);
    }
  });

  it('keeps the clear part of its hole empty and fades in around it', () => {
    const field = made();
    field.hole = holeAround({ x: 200, y: 150, width: 200, height: 100 });
    expect(field.hole).toEqual({ x: 300, y: 200, rx: 160, ry: 102 });
    const all = drawn(field);
    const reach = (s: Drawn) => Math.hypot((s.x - 300) / 160, (s.y - 200) / 102);
    expect(all.every((s) => reach(s) >= 0.52)).toBe(true);
    const near = all.filter((s) => reach(s) < 0.7);
    const far = all.filter((s) => reach(s) > 1.2);
    const mean = (list: Drawn[]) => list.reduce((sum, s) => sum + s.alpha, 0) / list.length;
    expect(mean(near)).toBeLessThan(mean(far) / 2);
  });

  it('lights the signs near the pointer, parts them and shows passing signs in the spaces', () => {
    const field = made();
    const rest = drawn(field);
    field.point(300, 200);
    for (let i = 0; i < 40; i++) field.step();
    expect(field.lively).toBe(true);
    const lit = drawn(field);
    const close = (s: Drawn) => Math.hypot(s.x - 300, s.y - 200) < 60;
    // More is drawn near it (the spaces' passing signs) and brighter than at rest.
    expect(lit.filter(close).length).toBeGreaterThan(rest.filter(close).length);
    const brightest = Math.max(...lit.filter(close).map((s) => s.alpha));
    expect(brightest).toBeGreaterThan(0.3);
    // A sign within reach stands off its cell, away from the pointer.
    const moved = lit.filter((s) => close(s) && cellAt(field, s.x, s.y) === -1);
    expect(moved.length).toBeGreaterThan(0);
    // Far from it nothing changed place.
    const far = lit.filter((s) => Math.hypot(s.x - 300, s.y - 200) > 170);
    expect(far.every((s) => cellAt(field, s.x, s.y) >= 0)).toBe(true);
  });

  it('fades the trail once the pointer is gone, then rests', () => {
    const field = made();
    field.point(300, 200);
    for (let i = 0; i < 40; i++) field.step();
    drawn(field);
    field.leave();
    expect(field.lively).toBe(true);
    for (let i = 0; i < 80; i++) {
      field.step();
      drawn(field);
    }
    expect(field.lively).toBe(false);
    expect(Math.max(...field.heat)).toBeLessThan(0.12);
  });

  it('is at rest for a still frame', () => {
    const field = made();
    field.point(300, 200);
    for (let i = 0; i < 20; i++) field.step();
    drawn(field);
    field.calm();
    expect([field.inside, field.on, Math.max(...field.heat)]).toEqual([false, 0, 0]);
    expect(drawn(field)).toEqual(drawn(field));
  });
});
