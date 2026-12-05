// How wide the Git tab's refs are: as the user left them, else as the tab's own width gives them.
// The graph beside them keeps its least width, and where the tab is too narrow for both the refs are
// not shown (the toolbar's branch switcher stands in for them). Pure.

import { ISLAND_GAP } from '$lib/layout/island.svelte';
import { PANES } from '$lib/stores/layout.svelte';

/** The graph's least width beside the refs. */
export const GRAPH_MIN = 360;
/** The graph's least width beside the right panel floating open over the tab, its tools folded. */
export const GRAPH_UNDER = 200;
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
 * `wanted`: the width the user left the refs at, if any.
 */
export function gitColumns(own: number, content: number, wanted: { refs: number | null }): GitColumns {
  const { min, max, default: widest } = PANES.gitRefs;
  const within = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  const known = own > 0;
  const refsAuto = !known
    ? widest
    : content > 0 && content < NARROW_CONTENT
      ? REFS_NARROW
      : within(own - ISLAND_GAP - GRAPH_WORDED, REFS_NARROW, widest);
  let refs = within(wanted.refs ?? refsAuto, min, max);
  if (!known) return { refs, refsMax: max, refsAuto };
  const room = own - ISLAND_GAP - GRAPH_MIN;
  refs = Math.min(refs, Math.max(min, room));
  return { refs, refsMax: Math.min(max, Math.max(refs, room)), refsAuto };
}
