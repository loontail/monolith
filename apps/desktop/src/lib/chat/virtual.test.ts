// The windowed list's math: the rows near the view, and what is
// read keeps its place when rows above it fold, open, come or go.

import { describe, expect, it } from 'vitest';
import { anchorsAt, anchorTop, atBottom, covers, indexAt, rowTops, visibleRange } from './virtual';

const index = (keys: readonly string[]) => new Map(keys.map((k, i) => [k, i]));

describe('the rows near the view', () => {
  it('are found by their tops, with what is around them', () => {
    const tops = rowTops([20, 40, 40, 100, 20]);
    expect([...tops]).toEqual([0, 20, 60, 100, 200, 220]);
    expect(indexAt(tops, 0)).toBe(0);
    expect(indexAt(tops, 59)).toBe(1);
    expect(indexAt(tops, 60)).toBe(2);
    expect(indexAt(tops, 999)).toBe(4);
    expect(visibleRange(tops, 30, 110)).toEqual([1, 4]);
    expect(visibleRange(rowTops([]), 0, 100)).toEqual([0, 0]);
    expect(atBottom(152, 20, 220)).toBe(true);
    expect(atBottom(100, 20, 220)).toBe(false);
  });

  it('are drawn anew only once those in the page come near an edge of the view', () => {
    // Ten rows of 100: rows 2 to 7 drawn, 200 to 800.
    const tops = rowTops(Array.from({ length: 10 }, () => 100));
    // A view 100 high with 50 to spare on each side.
    expect(covers(tops, [2, 8], 250, 100, 50)).toBe(true);
    expect(covers(tops, [2, 8], 650, 100, 50)).toBe(true);
    expect(covers(tops, [2, 8], 240, 100, 50)).toBe(false);
    expect(covers(tops, [2, 8], 660, 100, 50)).toBe(false);
    // Where the list ends there is nothing more to draw.
    expect(covers(tops, [0, 3], 0, 100, 500)).toBe(false);
    expect(covers(tops, [0, 10], 0, 100, 500)).toBe(true);
    expect(covers(tops, [6, 10], 900, 100, 500)).toBe(false);
    expect(covers(tops, [3, 10], 900, 100, 500)).toBe(true);
  });
});

describe('what is read', () => {
  const keys = ['u1', 'work', 'text', 'u2', 'work2', 'text2'];
  const heights = [40, 26, 400, 40, 26, 400];

  it('keeps its place when a line above it opens into hundreds of steps', () => {
    const before = rowTops(heights);
    // The view is scrolled up into the second answer.
    const scrollTop = 600;
    const anchors = anchorsAt(keys, before, scrollTop);
    expect(anchors[0]).toEqual({ key: 'text2', offset: before[5] - 600 });
    // The first line opens: 300 steps of 37 px stand after it.
    const steps = Array.from({ length: 300 }, (_, i) => `step:${i}`);
    const opened = [...keys.slice(0, 2), ...steps, ...keys.slice(2)];
    const tops = rowTops([40, 26, ...steps.map(() => 37), 400, 40, 26, 400]);
    const top = anchorTop(anchors, index(opened), tops);
    expect(top).toBe((tops[opened.indexOf('text2')] as number) - (anchors[0]?.offset ?? 0));
    // The row in view stands where it stood.
    expect((tops[opened.indexOf('text2')] as number) - (top as number)).toBe(before[5] - 600);
  });

  it('keeps its place when a turn above it folds, and falls back to the next row that is still there', () => {
    const tops = rowTops([400, 26, 400, 40, 26, 400]);
    const anchors = anchorsAt(keys, tops, 600);
    // The row in view (the first answer) folds into its line: the next one keeps its place.
    expect(anchors[0]?.key).toBe('text');
    const folded = ['u1', 'work', 'u2', 'work2', 'text2'];
    const after = rowTops([400, 26, 40, 26, 400]);
    const top = anchorTop(anchors, index(folded), after) as number;
    const u2 = anchors.find((a) => a.key === 'u2');
    expect((after[folded.indexOf('u2')] as number) - top).toBe(u2?.offset);
    // Nothing that was read is there any more: no place to keep.
    expect(anchorTop(anchors, index(['other']), rowTops([10]))).toBeNull();
  });
});
