// The arithmetic of a zoomed picture: it fits, zooms around the pointer and never leaves its box.
import { describe, expect, it } from 'vitest';
import { clampPan, clampScale, fitScale, panAround, placeOf, wheelFactor, ZOOM } from './zoom';

const picture = { w: 2000, h: 1000 };
const box = { w: 1016, h: 616 };

describe('the fit', () => {
  it('shows all of a large picture with room around it, a small one at its own size', () => {
    expect(fitScale(picture, box)).toBeCloseTo(0.492, 3);
    expect(fitScale({ w: 100, h: 50 }, box)).toBe(1);
    expect(fitScale({ w: 0, h: 0 }, box)).toBe(1);
  });

  it('a scale stays between the smallest and the largest', () => {
    expect(clampScale(1000)).toBe(ZOOM.max);
    expect(clampScale(0)).toBe(ZOOM.min);
    expect(clampScale(Number.NaN)).toBe(1);
  });
});

describe('the zoom', () => {
  it('keeps the point under the pointer where it is', () => {
    const from = 0.5;
    const to = 2;
    const at = { x: 300, y: 200 };
    const before = placeOf(picture, box, from, { x: 0, y: 0 });
    const ix = (at.x - before.x) / from;
    const iy = (at.y - before.y) / from;
    const pan = panAround(picture, box, from, to, { x: 0, y: 0 }, at);
    const after = placeOf(picture, box, to, pan);
    expect(after.x + ix * to).toBeCloseTo(at.x);
    expect(after.y + iy * to).toBeCloseTo(at.y);
  });

  it('a picture smaller than its box stays centred; a larger one shows no ground beside it', () => {
    expect(clampPan(picture, box, 0.4, { x: 120, y: -80 })).toEqual({ x: 0, y: 0 });
    const pan = clampPan(picture, box, 2, { x: 99_999, y: -99_999 });
    const place = placeOf(picture, box, 2, pan);
    expect(place.x).toBeCloseTo(0);
    expect(place.y + picture.h * 2).toBeCloseTo(box.h);
  });

  it('the wheel down zooms out, up zooms in, a notch about a step', () => {
    expect(wheelFactor(100)).toBeCloseTo(1 / ZOOM.step);
    expect(wheelFactor(-100)).toBeCloseTo(ZOOM.step);
    expect(wheelFactor(3, 1)).toBeLessThan(1);
    expect(wheelFactor(-100_000)).toBeCloseTo(Math.pow(ZOOM.step, 4));
  });
});
