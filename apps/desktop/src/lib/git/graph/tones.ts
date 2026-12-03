// What Find keeps of the graph's lines. A row it does not keep loses its colour, not its density:
// its lines are one solid grey (`--lane-off`). A line between two commits it keeps stays in its
// colour through the rows it does not (a branch in Solo reads whole past the commits of others); a
// line kept at one end only is in its colour through the kept rows at that end and turns grey (or
// back into its colour) along its stroke over the first row it does not keep; a line kept at
// neither end is grey all the way, past kept rows too, so the rows of other lines do not light it.
// Two passes over the rows, down and up. Pure.

import type { CellRow } from './layout';

/** A piece in its colour, grey, or turning from one to the other on its way down. */
export type Tone = 'on' | 'off' | 'fade' | 'rise';

export interface Tones {
  /** The tones of a row's pieces, in their order. */
  at(row: number): readonly Tone[];
}

const TONES: readonly Tone[] = ['off', 'rise', 'fade', 'on'];
/** A lane's line at a row's edge, on the way down: a child it comes from is kept (KIDS); it came
 *  from a kept child through kept rows only (DOWN). On the way up: its parent is kept (PARENT); it
 *  goes on to a kept parent through kept rows only (UP). */
const KIDS = 1;
const DOWN = 2;
const PARENT = 1;
const UP = 2;
/** What the pass down saw of a piece: at its top, and at its bottom (shifted by two). */
const BOTTOM = 2;

/**
 * The tones of `count` rows (`cell` their lanes, `kept` whether Find keeps each). `open`: a line that
 * goes on past the last row read has a kept parent where it has a kept child (Solo and Hide: what a
 * kept commit reaches is kept); else none.
 */
export function tonesOf(
  count: number,
  cell: (row: number) => CellRow | undefined,
  kept: (row: number) => boolean,
  open = false,
): Tones {
  const starts = new Int32Array(count + 1);
  for (let r = 0; r < count; r++) starts[r + 1] = (starts[r] ?? 0) + (cell(r)?.pieces.length ?? 0);
  const total = starts[count] ?? 0;
  const keeps = new Uint8Array(count);
  for (let r = 0; r < count; r++) keeps[r] = kept(r) ? 1 : 0;

  // Down: what each lane's line brings to the top of a row, and takes on to its bottom.
  const seen = new Uint8Array(total);
  let lanes: number[] = [];
  for (let r = 0; r < count; r++) {
    const pieces = cell(r)?.pieces ?? [];
    const own = keeps[r] === 1;
    const next: number[] = [];
    const at = starts[r] ?? 0;
    pieces.forEach((p, i) => {
      const top = p.kind === 'out' ? 0 : (lanes[p.from] ?? 0);
      seen[at + i] = top;
      if (p.kind === 'into') return;
      const goes = p.kind === 'out' ? (own ? KIDS | DOWN : 0) : (top & KIDS) | (own ? top & DOWN : 0);
      // A line that joins another on its way to the same parent: one line from there.
      next[p.to] = (next[p.to] ?? 0) | goes;
    });
    pieces.forEach((p, i) => {
      if (p.kind !== 'into') seen[at + i] = (seen[at + i] ?? 0) | ((next[p.to] ?? 0) << BOTTOM);
    });
    lanes = next;
  }

  // Up: what each lane's line goes on to from the bottom of a row; and each piece's tone.
  const tones = new Uint8Array(total);
  let below: number[] = open ? lanes.map((l) => (l & KIDS ? PARENT : 0)) : [];
  const on = (down: number, up: number) => ((down & KIDS && up & PARENT) || down & DOWN || up & UP ? 1 : 0);
  for (let r = count - 1; r >= 0; r--) {
    const pieces = cell(r)?.pieces ?? [];
    const own = keeps[r] === 1;
    const above: number[] = [];
    const at = starts[r] ?? 0;
    pieces.forEach((p, i) => {
      const saw = seen[at + i] ?? 0;
      const under = p.kind === 'into' ? 0 : (below[p.to] ?? 0);
      const over = p.kind === 'into' ? (own ? PARENT | UP : 0) : (under & PARENT) | (own ? under & UP : 0);
      if (p.kind !== 'out') above[p.from] = (above[p.from] ?? 0) | over;
      const top = p.kind === 'out' ? Number(own) : on(saw & 3, over);
      const bottom = p.kind === 'into' ? Number(own) : on(saw >> BOTTOM, under);
      tones[at + i] = (top << 1) | bottom;
    });
    below = above;
  }

  const rows = new Map<number, readonly Tone[]>();
  return {
    at(row) {
      const known = rows.get(row);
      if (known) return known;
      const from = starts[row] ?? 0;
      const made = Array.from(
        { length: (starts[row + 1] ?? from) - from },
        (_, i) => TONES[tones[from + i] ?? 3] ?? 'on',
      );
      rows.set(row, made);
      return made;
    },
  };
}
