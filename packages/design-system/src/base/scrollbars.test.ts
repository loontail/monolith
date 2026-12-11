// The arithmetic of the scroll bars: a thumb's length and place, a drag, a press beside it, what
// covers a bar.

import { describe, expect, it } from 'vitest';
import { clipOf, draggedTo, MIN_THUMB_PX, openRuns, SAMPLE_PX, thumbOf, towards } from './scrollbars';

describe('a thumb', () => {
  it('is as long a part of its track as the box shows of its content, and stands where the box is scrolled', () => {
    expect(thumbOf(200, 100, 400, 0)).toEqual({ start: 0, length: 50 });
    expect(thumbOf(200, 100, 400, 150)).toEqual({ start: 75, length: 50 });
    expect(thumbOf(200, 100, 400, 300)).toEqual({ start: 150, length: 50 });
  });

  it('is never shorter than one can take, and never off its track', () => {
    expect(thumbOf(200, 100, 100_000, 0).length).toBe(MIN_THUMB_PX);
    expect(thumbOf(200, 100, 100_000, 99_900)).toEqual({ start: 200 - MIN_THUMB_PX, length: MIN_THUMB_PX });
    // Past the end (an elastic scroll, a box that just shrank) and before the start.
    expect(thumbOf(200, 100, 400, 1000).start).toBe(150);
    expect(thumbOf(200, 100, 400, -20).start).toBe(0);
    expect(thumbOf(10, 100, 400, 0)).toEqual({ start: 0, length: 10 });
  });

  it('fills a track whose box shows all, and there is none without a track', () => {
    expect(thumbOf(200, 100, 100, 0)).toEqual({ start: 0, length: 200 });
    expect(thumbOf(0, 100, 400, 0)).toEqual({ start: 0, length: 0 });
  });
});

describe('a drag of the thumb', () => {
  it('scrolls the box as far, in its content, as the thumb went along the room it has', () => {
    // A 200 px track with a 50 px thumb: 150 px of room for 300 px of scrolling.
    expect(draggedTo(0, 75, 200, 50, 300)).toBe(150);
    expect(draggedTo(150, -30, 200, 50, 300)).toBe(90);
  });

  it('stops at both ends, and does nothing where the thumb has no room', () => {
    expect(draggedTo(100, 1000, 200, 50, 300)).toBe(300);
    expect(draggedTo(100, -1000, 200, 50, 300)).toBe(0);
    expect(draggedTo(40, 30, 200, 200, 300)).toBe(40);
  });
});

describe('a press on the track', () => {
  it('pages toward it, and not at all on the thumb', () => {
    const thumb = { start: 50, length: 40 };
    expect([towards(10, thumb), towards(50, thumb), towards(89, thumb), towards(90, thumb)]).toEqual([
      -1, 0, 0, 1,
    ]);
  });
});

describe('what covers a bar', () => {
  /** A line where the points in `covered` ([from, to) each) are covered. */
  const line = (...covered: [number, number][]) => {
    const asked: number[] = [];
    const open = (at: number) => {
      asked.push(at);
      return !covered.some(([from, to]) => at >= from && at < to);
    };
    return { open, asked };
  };

  it('leaves it whole where nothing does, asking the page every few points', () => {
    const { open, asked } = line();
    expect(openRuns(200, open)).toEqual([{ start: 0, length: 200 }]);
    expect(asked.length).toBe(Math.ceil(199 / SAMPLE_PX) + 1);
    expect(clipOf([{ start: 0, length: 200 }], 200, 'y')).toBe('');
  });

  it('cuts it to the pixel where a menu or a panel lies over its box', () => {
    expect(openRuns(300, line([0, 37]).open)).toEqual([{ start: 37, length: 263 }]);
    expect(openRuns(300, line([250, 300]).open)).toEqual([{ start: 0, length: 250 }]);
    expect(openRuns(300, line([100, 180]).open)).toEqual([
      { start: 0, length: 100 },
      { start: 180, length: 120 },
    ]);
    expect(openRuns(300, line([0, 300]).open)).toEqual([]);
  });

  it('is not cut by an edge thinner than a step that stands over its box, wherever the points fall', () => {
    for (const at of [3, 16, 40, 47])
      expect(openRuns(200, line([at, at + 6]).open), `at ${at}`).toEqual([{ start: 0, length: 200 }]);
  });

  it('is clipped to the parts left, along its own axis', () => {
    const runs = [
      { start: 0, length: 100 },
      { start: 180, length: 120 },
    ];
    expect(clipOf(runs, 300, 'y')).toBe(
      'polygon(0 0px, 100% 0px, 100% 100px, 0 100px, 0 180px, 100% 180px, 100% 300px, 0 300px)',
    );
    expect(clipOf([{ start: 37, length: 263 }], 300, 'x')).toBe(
      'polygon(37px 0, 37px 100%, 300px 100%, 300px 0)',
    );
  });
});
