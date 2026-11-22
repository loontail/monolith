// The math of the windowed message list (docs/design/chat-structured.md 5: long chats are
// windowed). Rows have measured heights, or an estimate until they were shown once.

/** Row tops: `tops[i]` is where row i starts, `tops[n]` the total height. */
export function rowTops(heights: readonly number[]): Float64Array {
  const tops = new Float64Array(heights.length + 1);
  for (let i = 0; i < heights.length; i++) tops[i + 1] = (tops[i] as number) + (heights[i] as number);
  return tops;
}

/** The first index whose row ends below `y` (binary search over the tops). */
export function indexAt(tops: Float64Array, y: number): number {
  const n = tops.length - 1;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((tops[mid + 1] as number) <= y) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(lo, Math.max(0, n - 1));
}

/** Rows [start, end) that intersect [from, to]. */
export function visibleRange(tops: Float64Array, from: number, to: number): [number, number] {
  const n = tops.length - 1;
  if (n <= 0) return [0, 0];
  const start = indexAt(tops, Math.max(0, from));
  let end = start;
  while (end < n && (tops[end] as number) < to) end++;
  return [start, Math.max(end, start + 1)];
}

/** Closer to the bottom than this counts as "at the bottom": new content keeps it in view. */
export const STICK_PX = 48;

export function atBottom(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= STICK_PX;
}

/**
 * How far to move the scroll position when rows change height: only rows that lie fully
 * above the first visible row push the content, so what the user reads stays in place.
 */
export function anchorShift(
  changes: readonly { top: number; before: number; after: number }[],
  scrollTop: number,
): number {
  let shift = 0;
  for (const c of changes) if (c.top + c.before <= scrollTop) shift += c.after - c.before;
  return shift;
}
