// How the graph's lanes are drawn: rows 32 px high, lanes 22 px apart however many there are (a
// graph wider than its column scrolls in it), the node in the middle of its row. A line comes into the
// node it ends in from the side, level with it: down its lane, a round corner, along the node's
// middle. A merge's line to the branch it took in leaves from the side the same way, along the node's
// middle and round a corner down its lane. So every bend stays in its node's row and a line is seen to
// reach the node it joins, not to run on into the lane above it. A line that steps aside beside a
// stash draws an S inside its row.

import type { ColumnSpec } from '$lib/components/ui';
import { HUES, type CellRow, type Piece } from './layout';

export const ROW = 32;
const MID = ROW / 2;
/** Between two lanes: an author's mark with its gap fits between the lines beside it. */
export const PITCH = 22;
/** The first node's distance from the left edge of the lanes, and the last one's from the right. */
const FIRST = 16;
/** A corner's radius, where a line turns from its lane to the node's middle. */
const RADIUS = 10;

export const nodeX = (lane: number): number => FIRST + PITCH * lane;

/**
 * The line from a commit's names to its node, every part of it (`RefLink`): its top, px down the
 * row, on the pixel row above the middle, and its width, thinner than a lane's.
 */
export const LINK = { top: MID - 1, width: 1 } as const;

/** The width the lanes take. */
export const lanesWidth = (lanes: number): number => 2 * FIRST + PITCH * Math.max(0, lanes - 1);

/** The Branch or tag column's own width, px, and the most its fit takes. */
const REFS_INITIAL = 140;
const REFS_MOST = 240;
/** What the names' cell adds round them, px: its padding (6 and 8) and a hair. */
const REFS_PAD = 16;
/**
 * The Branch or tag column's least, px: a first pill keeps its marks and the first letters of its
 * name (HEAD's its check, "m…" and its computer, a worktree's "tas…" and its two marks) in the
 * cell's padding (6 and 8), as beside Commit details in a 900 px window.
 */
export const REFS_LEAST = 88;

/**
 * The columns of a graph: the names, the lanes, the message, who, when. Who stands only in a table
 * that keeps the message its room beside it. Too narrow, the names narrow to a few letters first
 * (HEAD's pill keeps its mark, "main" and where it is), then who goes, then when, then the lanes
 * narrow (they scroll in their column), the names to their least last, where a pill keeps the
 * first letters of its name; narrower still, the message gives the rest.
 * When is as wide as its widest age ("59 min") and goes whole rather than cut it.
 */
export const GRAPH_COLUMNS: readonly ColumnSpec[] = [
  { id: 'refs', min: REFS_LEAST, max: 360, initial: REFS_INITIAL, give: 4, keep: 112 },
  { id: 'graph', min: 56, max: 2400, initial: lanesWidth(3), give: 3 },
  { id: 'message', min: 190, max: 1e5, initial: 190, fill: true },
  { id: 'author', min: 96, max: 240, initial: 140, give: 1, drop: true, from: 980 },
  { id: 'when', min: 60, max: 160, initial: 64, give: 2, drop: true },
];
/** The most lanes the Graph column is fitted to until it is dragged: more scroll in it. */
export const GRAPH_CAP = lanesWidth(9);
/** The Graph column's least: its head's name. */
const GRAPH_LEAST = 56;

/**
 * The Graph column's width until it is dragged, for `lanes` in a table `room` wide: as wide as the
 * lanes, up to nine of them and up to 30 % of the table, never under its head's name.
 */
export const graphFit = (lanes: number, room: number): number =>
  Math.min(
    Math.max(lanesWidth(lanes), GRAPH_LEAST),
    Math.max(GRAPH_LEAST, Math.min(GRAPH_CAP, Math.round(0.3 * room))),
  );

/**
 * The Branch or tag column's width until it is dragged, for the names of the first rows shown, the
 * widest of them `widest` px whole (a row's pill and the count of its other names), in a table `room`
 * wide: as wide as they need, never under its own width, nor over 15 % of the table (where that is
 * more than its own) or 240. A wide window shows a long branch's name whole; a table of 933 px or
 * less (a 1440 px window's is 575) keeps its own.
 */
export const refsFit = (widest: number, room: number): number =>
  Math.min(
    Math.max(REFS_INITIAL, Math.ceil(widest) + REFS_PAD),
    Math.max(REFS_INITIAL, Math.min(REFS_MOST, Math.round(0.15 * room))),
  );

/** The lanes of the rows, the widest of them. */
export function lanesOf(rows: readonly CellRow[]): number {
  let most = 1;
  for (const row of rows) {
    most = Math.max(most, row.lane + 1);
    for (const p of row.pieces) most = Math.max(most, p.from + 1, p.to + 1);
  }
  return most;
}

/**
 * At an edge of the Graph column that the lanes go on past, the lines fade out under the first
 * `FADE` px of this room and the rows' nodes cut out by it stand pinned in the rest, px.
 */
export const EDGE = 36;
export const FADE = 10;
/** A pinned node's middle, from the edge: its mark, then a short line of its lane's colour, px. */
export const PIN = 19;

/** The edges of a column `room` wide that lanes `width` wide, scrolled by `x`, go on past. */
export function pastEdges(x: number, width: number, room: number): { left: boolean; right: boolean } {
  return { left: x > 0.5, right: x < width - room - 0.5 };
}

/**
 * Where the middle of a node in `lane` stands in a column `room` wide with the lanes scrolled by `x`
 * (`past`: the edges they go on past): on its lane, or pinned at the edge it would be cut out by or
 * hidden under, moving with its lane until it gets there; `pinned` says at which.
 */
export function nodeAt(
  lane: number,
  x: number,
  room: number,
  past: { left: boolean; right: boolean },
): { at: number; pinned: 'left' | 'right' | null } {
  const own = nodeX(lane) - x;
  if (past.right && own > room - PIN) return { at: room - PIN, pinned: 'right' };
  if (past.left && own < PIN) return { at: PIN, pinned: 'left' };
  return { at: own, pinned: null };
}

/**
 * How far lanes `total` px wide, scrolled by `x` in a column `width` wide, go so that a node in
 * `lane` is in it, clear of an edge the lanes would still go on past; near the first or the last
 * lane the edge is the lanes' own.
 */
export function laneInView(lane: number, x: number, width: number, total = Infinity): number {
  const at = nodeX(lane);
  const most = Math.max(0, total - width);
  if (at - EDGE < x) return Math.min(most, Math.max(0, at - EDGE));
  if (at + EDGE > x + width) return Math.min(most, Math.max(0, at + EDGE - width));
  return x;
}

/**
 * What stands on a row's lane: the uncommitted changes, a stash, a merge (a ring), or a commit (its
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

/** The colour of a line's hue: there are `HUES`. */
export const laneColor = (hue: number): string => `var(--lane-${hue % HUES})`;

/** The soft ground of a line's hue, which text reads on: what belongs to that line. */
export const laneSoft = (hue: number): string => `var(--lane-${hue % HUES}-soft)`;

/**
 * The lane a line belongs to, whose colour it has: the one it runs down in. A line into a node came
 * down its upper lane (a branch that starts at its parent has the branch's colour); a line out of a
 * node goes on down its lower lane (a merge's line to the branch it took in has that branch's colour,
 * and one that joins a lane already on its way to the same parent has that lane's).
 */
export const laneOf = (piece: Piece): number => (piece.kind === 'out' ? piece.to : piece.from);

/** Lines past the node, the node's straight ones, then the bends. */
const rank = (p: Piece) => (p.kind === 'through' ? 0 : p.from === p.to ? 1 : 2);
const span = (p: { readonly from: number; readonly to: number }) => Math.abs(p.to - p.from);

/**
 * A row's pieces in the order they are drawn: the lines past the node, the node's straight ones,
 * then the bends, the farthest first. Bends into one node (branches that start at it) or out of it
 * lie on one another where they run level: each nearer one is drawn over the farther line, so each
 * line is seen to reach the node and none to end on another's.
 */
export function drawOrder(pieces: readonly Piece[]): Piece[] {
  return [...pieces].sort((a, b) => rank(a) - rank(b) || span(b) - span(a));
}

/** A piece's path in its row: down its lane, round a corner along the node's middle, or an S past it. */
export function piecePath({ kind, from, to }: Piece): string {
  const [x0, x1] = [nodeX(from), nodeX(to)];
  if (kind === 'through')
    return from === to ? `M${x0} 0V${ROW}` : `M${x0} 0C${x0} ${MID} ${x1} ${MID} ${x1} ${ROW}`;
  if (from === to) return kind === 'into' ? `M${x0} 0V${MID}` : `M${x0} ${MID}V${ROW}`;
  const r = RADIUS;
  const d = x1 > x0 ? r : -r;
  return kind === 'into'
    ? `M${x0} 0V${MID - r}q0 ${r} ${d} ${r}H${x1}`
    : `M${x0} ${MID}H${x1 - d}q${d} 0 ${d} ${r}V${ROW}`;
}

/** A line of a row as it is drawn. */
export interface Stroke {
  readonly d: string;
  readonly hue: number;
  readonly dashed?: boolean;
  /** Where it starts, px down the row: a dashed one's dashes go on from the row above. */
  readonly y: number;
  /** The piece it draws. */
  readonly piece: Piece;
}

/** What a row draws of its lines, in the order they are drawn (`drawOrder`). */
export function rowStrokes(pieces: readonly Piece[]): Stroke[] {
  return drawOrder(pieces).map((piece) => ({
    d: piecePath(piece),
    hue: piece.hue,
    ...(piece.dashed ? { dashed: true } : {}),
    y: piece.kind === 'out' ? MID : 0,
    piece,
  }));
}
