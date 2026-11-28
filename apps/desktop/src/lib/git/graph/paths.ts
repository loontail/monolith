// How the graph's lanes are drawn: rows 30 px high, lanes 20 px apart however many there are (a
// graph wider than its column scrolls in it), the node in the middle of its row, and a round corner
// where a line turns into another lane.

import type { ColumnSpec } from '$lib/components/ui';
import type { Piece } from './layout';

export const ROW = 30;
const MID = ROW / 2;
/** Between two lanes: an author's mark fits between the lines beside it. */
export const PITCH = 20;
/** The first node's distance from the left edge of the lanes, and the last one's from the right. */
const FIRST = 14;
const RADIUS = 8;

export const nodeX = (lane: number): number => FIRST + PITCH * lane;

/**
 * The columns of a graph: the names, the lanes, the message, when. Too narrow, the lanes give way
 * first (they scroll in their column), then when goes, then the names.
 */
export const GRAPH_COLUMNS: readonly ColumnSpec[] = [
  { id: 'refs', min: 56, max: 360, initial: 140, give: 2 },
  { id: 'graph', min: 48, max: 2400, initial: 84, give: 0 },
  { id: 'message', min: 190, max: 1e5, initial: 190, fill: true },
  { id: 'when', min: 44, max: 160, initial: 64, give: 1, drop: true },
];
/** Until it is dragged, the Graph column is as wide as its lanes, up to this. */
export const GRAPH_FIT = 260;

/** The width the lanes take. */
export const lanesWidth = (lanes: number): number => 2 * FIRST + PITCH * Math.max(0, lanes - 1);

/**
 * What stands on a row's lane: the uncommitted changes, a stash, a merge (a dot), or a commit (its
 * author's mark).
 */
export type GraphNode =
  | { readonly kind: 'work' }
  | { readonly kind: 'stash' }
  | { readonly kind: 'merge' }
  | {
      readonly kind: 'commit';
      readonly name: string;
      readonly email: string;
      /** Their picture from the repository's connected host; else their letters. */
      readonly face?: string | null;
    };

/** There are six lane colours. */
export const laneColor = (lane: number): string => `var(--lane-${lane % 6})`;

/**
 * The lane a line belongs to, whose colour it has: the one it runs down in. A line into a node came
 * down its upper lane (a branch that starts at its parent has the branch's colour); a line out of a
 * node goes on down its lower lane (a merge's line to the branch it took in has that branch's colour,
 * and one that joins a lane already on its way to the same parent has that lane's).
 */
export const laneOf = (piece: Piece): number => (piece.kind === 'out' ? piece.to : piece.from);

/**
 * A row's pieces in the order they are drawn: the lines past the node, the node's straight ones,
 * then the bends, the farthest first. Bends into one node (branches that start at it) or out of it
 * lie on one another where they run level: each nearer one is drawn over the farther line, so each
 * line is seen to reach the node and none to end on another's.
 */
export function drawOrder(pieces: readonly Piece[]): Piece[] {
  const rank = (p: Piece) => (p.kind === 'through' ? 0 : p.from === p.to ? 1 : 2);
  const span = (p: Piece) => Math.abs(p.to - p.from);
  return [...pieces].sort((a, b) => rank(a) - rank(b) || span(b) - span(a));
}

export function piecePath({ kind, from, to }: Piece): string {
  const [x0, x1] = [nodeX(from), nodeX(to)];
  if (kind === 'through') return `M${x0} 0V${ROW}`;
  if (from === to) return kind === 'into' ? `M${x0} 0V${MID}` : `M${x0} ${MID}V${ROW}`;
  const r = RADIUS;
  const d = x1 > x0 ? r : -r;
  return kind === 'into'
    ? `M${x0} 0V${MID - r}q0 ${r} ${d} ${r}H${x1}`
    : `M${x0} ${MID}H${x1 - d}q${d} 0 ${d} ${r}V${ROW}`;
}
