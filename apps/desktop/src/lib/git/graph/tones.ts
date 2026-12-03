// What Find keeps of the graph's lines. A row it does not keep loses its colour, not its density:
// its lines are one solid grey (`--lane-off`). A line between two commits it keeps stays in its
// colour through the rows it does not (a branch in Solo reads whole past the commits of others); a
// line kept at one end only is in its colour through the kept rows at that end and turns grey (or
// back into its colour) along its stroke over the first row it does not keep; a line kept at
// neither end is grey all the way, past kept rows too, so the rows of other lines do not light it.
// Two passes over the rows, down and up, over typed arrays: it runs again for every chunk of a long
// history that comes while Find keeps some rows, so it reads each row once and makes nothing per
// piece. Pure.

import type { CellRow, Piece } from './layout';

/** A piece in its colour, grey, or turning from one to the other on its way down. */
export type Tone = 'on' | 'off' | 'fade' | 'rise';

export interface Tones {
  /** The tones of a row's pieces, in their order. */
  at(row: number): readonly Tone[];
}

/** By the colour at a piece's top (2) and at its bottom (1). */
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
const NONE: readonly Piece[] = [];

/** In its colour at an end where it comes from a kept child and goes to a kept parent, or runs to
 *  either through kept rows only. */
const lit = (down: number, up: number): number =>
  (down & KIDS && up & PARENT) || down & DOWN || up & UP ? 1 : 0;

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
  // Each row read once: its pieces, where they start among all, whether it is kept, and how many
  // lanes there are.
  const rows: (readonly Piece[])[] = [];
  const starts = new Int32Array(count + 1);
  const keeps = new Uint8Array(count);
  let lanes = 1;
  for (let r = 0; r < count; r++) {
    const pieces = cell(r)?.pieces ?? NONE;
    rows.push(pieces);
    starts[r + 1] = (starts[r] as number) + pieces.length;
    keeps[r] = kept(r) ? 1 : 0;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i] as Piece;
      if (p.from >= lanes) lanes = p.from + 1;
      if (p.to >= lanes) lanes = p.to + 1;
    }
  }
  const seen = new Uint8Array(starts[count] as number);
  const tones = new Uint8Array(starts[count] as number);

  // Down: what each lane's line brings to the top of a row, and takes on to its bottom.
  let top = new Uint8Array(lanes);
  let bottom = new Uint8Array(lanes);
  for (let r = 0; r < count; r++) {
    const pieces = rows[r] as readonly Piece[];
    const own = keeps[r] === 1;
    const at = starts[r] as number;
    bottom.fill(0);
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i] as Piece;
      const was = p.kind === 'out' ? 0 : (top[p.from] as number);
      seen[at + i] = was;
      if (p.kind === 'into') continue;
      // A line that joins another on its way to the same parent: one line from there.
      bottom[p.to] =
        (bottom[p.to] as number) |
        (p.kind === 'out' ? (own ? KIDS | DOWN : 0) : (was & KIDS) | (own ? was & DOWN : 0));
    }
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i] as Piece;
      if (p.kind !== 'into') seen[at + i] = (seen[at + i] as number) | ((bottom[p.to] as number) << BOTTOM);
    }
    [top, bottom] = [bottom, top];
  }

  // Up: what each lane's line goes on to from the bottom of a row; and each piece's tone.
  let below = new Uint8Array(lanes);
  let above = new Uint8Array(lanes);
  if (open) for (let l = 0; l < lanes; l++) below[l] = (top[l] as number) & KIDS ? PARENT : 0;
  for (let r = count - 1; r >= 0; r--) {
    const pieces = rows[r] as readonly Piece[];
    const own = keeps[r] === 1;
    const at = starts[r] as number;
    above.fill(0);
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i] as Piece;
      const saw = seen[at + i] as number;
      const under = p.kind === 'into' ? 0 : (below[p.to] as number);
      const over = p.kind === 'into' ? (own ? PARENT | UP : 0) : (under & PARENT) | (own ? under & UP : 0);
      if (p.kind !== 'out') above[p.from] = (above[p.from] as number) | over;
      const upper = p.kind === 'out' ? Number(own) : lit(saw & 3, over);
      const lower = p.kind === 'into' ? Number(own) : lit(saw >> BOTTOM, under);
      tones[at + i] = (upper << 1) | lower;
    }
    [below, above] = [above, below];
  }

  const made = new Map<number, readonly Tone[]>();
  return {
    at(row) {
      const known = made.get(row);
      if (known) return known;
      const from = starts[row] ?? 0;
      const end = starts[row + 1] ?? from;
      const list: Tone[] = [];
      for (let i = from; i < end; i++) list.push(TONES[tones[i] as number] as Tone);
      made.set(row, list);
      return list;
    },
  };
}
