// How the graph's lanes are drawn: rows 30 px high, the node in
// the middle of its row, and a round corner where a line turns into another lane.

import type { Piece } from './layout';

export const ROW = 30;
const MID = ROW / 2;
/** The first node's distance from the left edge of the lanes' box. */
const FIRST = 14;
const WIDE = 17;
const NARROW = 9;
/** Lanes that are drawn far apart, and lanes that are drawn at all. */
const WIDE_LANES = 13;
export const MAX_LANES = 24;
/** The Graph column with up to five lanes, and at most. */
const COLUMN = 84;
const COLUMN_MAX = 220;
/** The lanes' box begins this far left of the column. */
export const OVERHANG = 10;

export const pitchFor = (lanes: number): number => (lanes > WIDE_LANES ? NARROW : WIDE);

export const columnWidth = (lanes: number): number =>
  Math.min(COLUMN_MAX, COLUMN + WIDE * Math.max(0, lanes - 5));

export const nodeX = (lane: number, pitch: number): number => FIRST + pitch * lane;

/** There are six lane colours. */
export const laneColor = (lane: number): string => `var(--lane-${lane % 6})`;

/**
 * The lane a line belongs to, whose colour it has: the one it runs down in. A line into a node came
 * down its upper lane (a branch that starts at its parent has the branch's colour); a line out of a
 * node goes on down its lower lane (a merge's line to the branch it took in has that branch's colour,
 * and one that joins a lane already on its way to the same parent has that lane's).
 */
export const laneOf = (piece: Piece): number => (piece.kind === 'out' ? piece.to : piece.from);

/** The lanes a line touches: one past the right one is where it is cut. */
export const rightOf = (piece: Piece): number => Math.max(piece.from, piece.to);

export function piecePath({ kind, from, to }: Piece, pitch: number): string {
  const [x0, x1] = [nodeX(from, pitch), nodeX(to, pitch)];
  if (kind === 'through') return `M${x0} 0V${ROW}`;
  if (from === to) return kind === 'into' ? `M${x0} 0V${MID}` : `M${x0} ${MID}V${ROW}`;
  const r = pitch === NARROW ? 5 : 8;
  const d = x1 > x0 ? r : -r;
  return kind === 'into'
    ? `M${x0} 0V${MID - r}q0 ${r} ${d} ${r}H${x1}`
    : `M${x0} ${MID}H${x1 - d}q${d} 0 ${d} ${r}V${ROW}`;
}
