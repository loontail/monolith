// For the tests: whether a graph's lines are whole, as they are laid out and as each row draws them.
// Every line from a commit goes down, piece after piece, to the node of a parent of it; every end of
// a stroke meets another stroke, a node, or the top or foot of the list; a turn on an edge between
// two rows is drawn by both.

import type { CellRow, CommitLike, Piece } from './layout';
import { edgeOf, nodeX, ROW, rowStrokes, turnPath } from './paths';

const MID = ROW / 2;

/** The rows as the graph draws them: without the line of the changes where there are none. */
const seen = (rows: readonly CellRow[], work: boolean) =>
  rows.map((row) => (work ? row.pieces : row.pieces.filter((p) => !p.work)));

/**
 * The lines that do not go whole from a commit to a parent of it: each followed down from the
 * commit's node, through the rows on the way, to the node it ends in.
 */
export function brokenLines(
  commits: readonly CommitLike[],
  rows: readonly CellRow[],
  work = false,
): string[] {
  const pieces = seen(rows, work);
  const index = new Map(commits.map((c, i) => [c.id, i]));
  const broken: string[] = [];
  commits.forEach((commit, r) => {
    for (const out of pieces[r]?.filter((p) => p.kind === 'out') ?? []) {
      let lane = out.to;
      let at = r + 1;
      let end: number | null = null;
      for (; at < commits.length; at++) {
        const next: Piece | undefined = pieces[at]?.find((p) => p.kind !== 'out' && p.from === lane);
        if (!next) break;
        if (next.kind === 'into') {
          end = at;
          break;
        }
        lane = next.to;
      }
      // Past the rows that are read: its parent is further down.
      if (end === null && at >= commits.length) continue;
      const parent = end === null ? undefined : commits[end];
      if (!parent || !commit.parents.includes(parent.id))
        broken.push(`${commit.id}: its line from lane ${out.from} stops before row ${at} (lane ${lane})`);
      else if ((index.get(parent.id) ?? -1) <= r) broken.push(`${commit.id}: its line goes up`);
    }
  });
  return broken;
}

type Point = readonly [number, number];

/** A stroke's ends and its parts straight down, px down the row. */
function shape(d: string): { start: Point; end: Point; downs: [number, number, number][] } {
  let [x, y] = [0, 0];
  let start: Point = [0, 0];
  const downs: [number, number, number][] = [];
  const parts = [...d.matchAll(/([MVHQqC])([^MVHQqC]*)/gu)];
  for (const [, op, args = ''] of parts) {
    const n = args
      .trim()
      .split(/[\s,]+/u)
      .map(Number);
    if (op === 'M') {
      [x, y] = [n[0] ?? 0, n[1] ?? 0];
      start = [x, y];
    } else if (op === 'V') {
      const to = n[0] ?? 0;
      downs.push([x, Math.min(y, to), Math.max(y, to)]);
      y = to;
    } else if (op === 'H') x = n[0] ?? 0;
    else if (op === 'q') [x, y] = [x + (n[2] ?? 0), y + (n[3] ?? 0)];
    else if (op === 'Q') [x, y] = [n[2] ?? 0, n[3] ?? 0];
    else [x, y] = [n[4] ?? 0, n[5] ?? 0];
  }
  return { start, end: [x, y], downs };
}

/**
 * The ends of the strokes that meet nothing, as the rows draw them (`rowStrokes` with the rows
 * beside each), and the turns on an edge that one of its two rows leaves out.
 */
export function looseEnds(rows: readonly CellRow[], work = false): string[] {
  const pieces = seen(rows, work);
  const drawn = pieces.map((row, r) =>
    rowStrokes(row, pieces[r - 1], pieces[r + 1]).map((s) => {
      const top = r * ROW;
      const { start, end, downs } = shape(s.d);
      const abs = (p: Point): Point => [p[0], p[1] + top];
      return {
        d: s.d,
        row: r,
        top,
        ends: [abs(start), abs(end)],
        downs: downs.map(([x, a, b]) => [x, a + top, b + top]),
      };
    }),
  );
  const last = rows.length * ROW;
  const loose: string[] = [];
  for (const stroke of drawn.flat()) {
    // A point of a row is drawn by it or by the rows beside it.
    const all = drawn.slice(Math.max(0, stroke.row - 1), stroke.row + 2).flat();
    for (const [x, y] of stroke.ends) {
      const inside = y >= stroke.top && y <= stroke.top + ROW;
      // The half of a turn in the row beside: that row draws it too (checked below).
      if (!inside) continue;
      const node = rows[stroke.row];
      if (node && x === nodeX(node.lane) && y === stroke.top + MID) continue;
      if (y === 0 || y === last) continue;
      const met = all.some(
        (other) =>
          other !== stroke &&
          y >= other.top &&
          y <= other.top + ROW &&
          (other.ends.some(([ox, oy]) => ox === x && oy === y) ||
            other.downs.some(([ox, a, b]) => ox === x && y >= a && y <= b)),
      );
      if (!met) loose.push(`row ${stroke.row}: ${stroke.d} ends at ${x} ${y - stroke.top} on nothing`);
    }
  }
  for (let r = 0; r + 1 < pieces.length; r++) {
    for (const turn of edgeOf(pieces[r], pieces[r + 1]).turns) {
      if (!drawn[r]?.some((s) => s.d === turnPath(turn, ROW)))
        loose.push(`row ${r}: the upper half of ${turn.from}>${turn.to} is not drawn`);
      if (!drawn[r + 1]?.some((s) => s.d === turnPath(turn, 0)))
        loose.push(`row ${r + 1}: the lower half of ${turn.from}>${turn.to} is not drawn`);
    }
  }
  return loose;
}
