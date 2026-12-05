// The math of the windowed message list (long chats are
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

/**
 * Whether the rows [start, end) in the page still reach `margin` px past the view, `height` high from
 * `top`, on either side (or the list ends there): while they do, scrolling needs no other rows.
 */
export function covers(
  tops: Float64Array,
  [start, end]: readonly [number, number],
  top: number,
  height: number,
  margin: number,
): boolean {
  const n = tops.length - 1;
  const above = start <= 0 || (tops[start] as number) <= top - margin;
  const below = end >= n || (tops[end] as number) >= top + height + margin;
  return above && below;
}

/** Closer to the end than this counts as at the end: new content keeps it in view. */
export const STICK_PX = 48;

export function atBottom(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= STICK_PX;
}

/** A row and where its top stands from the view's top (negative: above it). */
export interface Anchor {
  key: string;
  offset: number;
}

/** How many rows a fold may take from the view before its place is lost. */
const CANDIDATES = 200;

/**
 * What is read: the first row in view and those after it, for a list whose rows change. The first
 * that is still there keeps its place.
 */
export function anchorsAt(
  keys: readonly string[],
  tops: Float64Array,
  scrollTop: number,
  from = indexAt(tops, scrollTop),
): Anchor[] {
  const out: Anchor[] = [];
  for (let i = from; i < Math.min(keys.length, from + CANDIDATES); i++)
    out.push({ key: keys[i] as string, offset: (tops[i] as number) - scrollTop });
  return out;
}

/** The scroll position that puts the first anchor that is still there back; null without one. */
export function anchorTop(
  anchors: readonly Anchor[],
  index: ReadonlyMap<string, number>,
  tops: Float64Array,
): number | null {
  for (const { key, offset } of anchors) {
    const i = index.get(key);
    if (i !== undefined) return Math.max(0, (tops[i] as number) - offset);
  }
  return null;
}
