// How the graph's lanes are drawn: rows 32 px high, lanes 22 px apart however many there are (a
// graph wider than its column scrolls in it), the node in the middle of its row. A line turns into
// another lane on the edge between two rows, with a round corner on each side of it: a branch's
// line leaves its merge straight down and turns under it, a line that ends in a commit turns over
// it and comes in from above. Both rows draw such a turn, each the half inside it. A line that
// steps aside beside a stash draws an S inside its row, and so does a turn whose run along the edge
// would lie on another one there.

import type { ColumnSpec } from '$lib/components/ui';
import { HUES, type CellRow, type Piece } from './layout';

export const ROW = 32;
const MID = ROW / 2;
/** Between two lanes: an author's mark with its gap fits between the lines beside it. */
export const PITCH = 22;
/** The first node's distance from the left edge of the lanes, and the last one's from the right. */
const FIRST = 16;
/** A corner's radius: a turn takes this much of each row beside the edge it runs along. */
const RADIUS = 8;

export const nodeX = (lane: number): number => FIRST + PITCH * lane;

/**
 * The columns of a graph: the names, the lanes, the message, when. Too narrow, when goes first, then
 * the names narrow, the lanes last (they scroll in their column).
 */
export const GRAPH_COLUMNS: readonly ColumnSpec[] = [
  { id: 'refs', min: 56, max: 360, initial: 140, give: 1 },
  { id: 'graph', min: 48, max: 2400, initial: 76, give: 2 },
  { id: 'message', min: 190, max: 1e5, initial: 190, fill: true },
  { id: 'when', min: 44, max: 160, initial: 60, give: 0, drop: true },
];
/** Until it is dragged, the Graph column is as wide as the lanes it shows, up to this or half the table. */
export const GRAPH_FIT = 260;

/** The width the lanes take. */
export const lanesWidth = (lanes: number): number => 2 * FIRST + PITCH * Math.max(0, lanes - 1);

/** The Graph column's width until it is dragged, for `lanes` in a table `room` wide. */
export const graphFit = (lanes: number, room: number): number =>
  Math.min(lanesWidth(lanes), Math.max(GRAPH_FIT, Math.round(room / 2)));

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
 * How far lanes scrolled by `x` in a column `width` wide go so that a node in `lane` is in it, with
 * the room around it the first one has at the edge.
 */
export function laneInView(lane: number, x: number, width: number): number {
  const at = nodeX(lane);
  if (at - FIRST < x) return Math.max(0, at - FIRST);
  if (at + FIRST > x + width) return Math.max(0, at + FIRST - width);
  return x;
}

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

/** The colour of a line's hue: there are `HUES`. */
export const laneColor = (hue: number): string => `var(--lane-${hue % HUES})`;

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

/** A piece's bend inside its own row: along the node's middle, or an S past it. */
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

/** A line that turns on an edge between two rows, from its lane above the edge to its lane below. */
export interface Turn {
  readonly from: number;
  readonly to: number;
  readonly hue: number;
  readonly dashed?: boolean;
}

/** How the lines cross the edge between two rows. */
export interface Edge {
  /** The lanes a line crosses it in straight. */
  readonly straight: ReadonlySet<number>;
  /** The lines that turn on it. */
  readonly turns: readonly Turn[];
  /** The bends out of the upper row's node, and into the lower row's, that turn on it. */
  readonly bends: ReadonlySet<Piece>;
}

const overlap = (a: { from: number; to: number }, b: { from: number; to: number }) =>
  Math.max(Math.min(a.from, a.to), Math.min(b.from, b.to)) <
  Math.min(Math.max(a.from, a.to), Math.max(b.from, b.to));

/**
 * The edge between a row (`up`) and the row under it (`down`); undefined: there is none, or it is not
 * read yet. A turn needs a row on each side. A bend out of a node turns on the edge under it unless
 * its line steps aside in the row below; a bend into a node turns on the edge over it unless the line
 * stepped aside in the row above or its run would lie on a turn out of the upper node: those bend in
 * their own row.
 */
export function edgeOf(up: readonly Piece[] | undefined, down: readonly Piece[] | undefined): Edge {
  const leaving = (up ?? []).filter((p) => p.kind !== 'into');
  const entering = (down ?? []).filter((p) => p.kind !== 'out');
  const steps = (p: Piece | undefined) => p !== undefined && p.kind === 'through' && p.from !== p.to;
  /** The piece below the edge that goes on in each lane. */
  const below = new Map(entering.map((q) => [q.from, q]));
  const bends = new Set<Piece>();
  if (up && down) {
    const outs = leaving.filter((p) => p.kind === 'out' && p.from !== p.to && !steps(below.get(p.to)));
    for (const p of outs) bends.add(p);
    for (const q of entering) {
      if (q.kind !== 'into' || q.from === q.to) continue;
      if (leaving.some((p) => p.to === q.from && steps(p)) || outs.some((p) => overlap(p, q))) continue;
      bends.add(q);
    }
  }
  /** The lane a line reaches the edge in, and the one it leaves it in. */
  const upper = (p: Piece) => (bends.has(p) ? p.from : p.to);
  const lower = (q: Piece) => (bends.has(q) ? q.to : q.from);
  const straight = new Set<number>();
  const turns: Turn[] = [];
  for (const p of leaving) {
    const q = below.get(p.to);
    const [a, b] = [upper(p), q ? lower(q) : p.to];
    if (a === b) {
      straight.add(a);
      continue;
    }
    // A line has the colour of the lane it runs down in: a turn out of a node the lower one's, a turn
    // into a node the upper one's (`laneOf`); each is the colour of the piece that bends.
    const own = bends.has(p) || !q ? p : q;
    turns.push({ from: a, to: b, hue: own.hue, ...(own.dashed ? { dashed: true } : {}) });
  }
  // Nothing above: the lines of the first row start at its top.
  if (!up) for (const q of entering) straight.add(lower(q));
  return { straight, turns, bends };
}

/** A turn on an edge `y` px down the row: down its lane to the corner, along the edge, the corner down. */
export function turnPath({ from, to }: Turn, y: number): string {
  const [a, b] = [nodeX(from), nodeX(to)];
  const d = b > a ? RADIUS : -RADIUS;
  return `M${a} ${y - RADIUS}Q${a} ${y} ${a + d} ${y}H${b - d}Q${b} ${y} ${b} ${y + RADIUS}`;
}

/** A line of a row as it is drawn. */
export interface Stroke {
  readonly d: string;
  readonly hue: number;
  readonly dashed?: boolean;
  /** Where it starts, px down the row: a dashed one's dashes go on from the row above. */
  readonly y: number;
}

/**
 * What a row draws of its lines, in the order they are drawn (`drawOrder`, the turns on its edges
 * among the bends): each piece down its lane, trimmed where a turn on an edge takes over, a bend that
 * stays in the row, and its half of the turns on the edge over it and under it. `above` and `below`:
 * the pieces of the rows beside it, undefined where there is none or it is not read yet.
 */
export function rowStrokes(
  pieces: readonly Piece[],
  above?: readonly Piece[],
  below?: readonly Piece[],
): Stroke[] {
  const top = edgeOf(above, pieces);
  const foot = edgeOf(pieces, below);
  const drawn: { stroke: Stroke; rank: number; span: number }[] = [];
  const add = (stroke: Stroke, r: number, s: number) => drawn.push({ stroke, rank: r, span: s });
  for (const p of pieces) {
    const look = { hue: p.hue, ...(p.dashed ? { dashed: true } : {}) };
    const turns = top.bends.has(p) || foot.bends.has(p);
    if (p.from !== p.to && !turns) {
      add({ d: piecePath(p), y: p.kind === 'out' ? MID : 0, ...look }, rank(p), span(p));
      continue;
    }
    // Down its lane: a bend that turns on an edge runs in its node's lane between the node and the
    // corner; a straight piece meets the next row's line on the edge, or the corner of a turn there.
    const lane = p.kind === 'out' ? p.from : p.to;
    const y0 = p.kind === 'out' ? MID : turns || !top.straight.has(lane) ? RADIUS : 0;
    const y1 = p.kind === 'into' ? MID : turns || !foot.straight.has(lane) ? ROW - RADIUS : ROW;
    const x = nodeX(lane);
    if (y1 > y0) add({ d: `M${x} ${y0}V${y1}`, y: y0, ...look }, rank(p), span(p));
  }
  for (const turn of top.turns) add(stroke(turn, 0), 2, span(turn));
  for (const turn of foot.turns) add(stroke(turn, ROW), 2, span(turn));
  return drawn.sort((a, b) => a.rank - b.rank || b.span - a.span).map((d) => d.stroke);
}

const stroke = (turn: Turn, y: number): Stroke => ({
  d: turnPath(turn, y),
  y: y - RADIUS,
  hue: turn.hue,
  ...(turn.dashed ? { dashed: true } : {}),
});
