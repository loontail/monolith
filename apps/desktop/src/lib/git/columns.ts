// How wide the Git tab's refs are: as the user left them, else as the tab's width beside the right
// column gives them.
// The graph beside them keeps its least width, and where the tab is too narrow for both the refs are
// not shown (the toolbar's branch switcher stands in for them). Pure.

import { ISLAND_GAP } from '$lib/layout/island.svelte';
import { PANES } from '$lib/stores/layout.svelte';

/** The graph's least width beside the refs. */
export const GRAPH_MIN = 360;
/**
 * The graph's width that keeps every word of its head of tools: in wide content the refs take only
 * what the tab has beyond it, from 200 up to their own width.
 */
export const GRAPH_WORDED = 576;
/** Under this width of the tab the refs are not shown: their least width, the frame and the graph's. */
export const REFS_SHOWN = PANES.gitRefs.min + ISLAND_GAP + GRAPH_MIN;
/** The refs' width in content narrower than this, and the least they keep in wider content. */
const REFS_NARROW = 200;
const NARROW_CONTENT = 1100;

export interface GitColumns {
  refs: number;
  /** How far their edge may go now. */
  refsMax: number;
  /** What a double click on their edge puts back: the width the tab gives them. */
  refsAuto: number;
}

/**
 * `own`: the width of the tab, `content`: of the content column, either 0 before it is known;
 * `wanted`: the width the user left the refs at, if any; `beside`: the tab's width beside the right
 * column docked, open or not (`own` where it floats), which their own width is taken from, so the
 * column opening and closing moves only the graph's right edge.
 */
export function gitColumns(
  own: number,
  content: number,
  wanted: { refs: number | null },
  beside = own,
): GitColumns {
  const { min, max, default: widest } = PANES.gitRefs;
  const within = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  const known = own > 0;
  const given = !known
    ? widest
    : content > 0 && content < NARROW_CONTENT
      ? REFS_NARROW
      : within(beside - ISLAND_GAP - GRAPH_WORDED, REFS_NARROW, widest);
  // Beside the open column they leave the graph its least width, and keep that width with it closed;
  // where they are not shown beside it open, they take what the closed column leaves them.
  const refsAuto = known && beside >= REFS_SHOWN ? Math.min(given, beside - ISLAND_GAP - GRAPH_MIN) : given;
  let refs = within(wanted.refs ?? refsAuto, min, max);
  if (!known) return { refs, refsMax: max, refsAuto };
  const room = own - ISLAND_GAP - GRAPH_MIN;
  refs = Math.min(refs, Math.max(min, room));
  return { refs, refsMax: Math.min(max, Math.max(refs, room)), refsAuto };
}
