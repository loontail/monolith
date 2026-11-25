// A file's diff as the rows of `DiffView` (docs/design/redesign/git.md 2.4, 2.7): the changed lines with
// three lines around each change, longer runs of unchanged lines folded into one row that opens, the
// notes of a rename, a mode or a cut, and for Split the old and the new side beside each other. Pure: the
// view windows what this gives.

import type { FileDiff } from '../api';

/** Unchanged lines kept around a change. */
export const KEEP = 3;

/** One line of the diff, in the order git gave them. */
export interface Line {
  /** Its place among all lines. */
  readonly at: number;
  readonly kind: 'context' | 'add' | 'del';
  readonly old: number | null;
  readonly new: number | null;
  readonly text: string;
  /** The file ends here without a line break. */
  readonly noNewline: boolean;
  /** The run of changed lines it is one of; -1 for an unchanged line. */
  readonly block: number;
}

/** A run of changed lines: what "these lines" are when none is selected. */
export interface Block {
  readonly id: number;
  /** Its first and last line (`Line.at`). */
  readonly from: number;
  readonly to: number;
}

/** What a note row says. */
export type Note = 'renamed' | 'mode' | 'truncated';

export type Row =
  /** Unified: one line. */
  | { readonly kind: 'line'; readonly line: Line }
  /** Split: the old side's line and the new side's; null where the other side has more. */
  | { readonly kind: 'pair'; readonly left: Line | null; readonly right: Line | null }
  /**
   * Unchanged lines that are not shown; `id` is where they start in the old file. Between two pieces
   * of a diff that was read with three lines of context only, it cannot open.
   */
  | {
      readonly kind: 'fold';
      readonly id: number;
      readonly count: number;
      readonly open: boolean;
      readonly openable: boolean;
    }
  | { readonly kind: 'note'; readonly note: Note };

/** The lines of every piece, one after the other, with their runs of changes numbered. */
export function linesOf(diff: FileDiff): Line[] {
  const lines: Line[] = [];
  let block = -1;
  for (const hunk of diff.hunks) {
    let inBlock = false;
    for (const l of hunk.lines) {
      const changed = l.kind !== 'context';
      if (changed && !inBlock) block++;
      inBlock = changed;
      lines.push({
        at: lines.length,
        kind: l.kind,
        old: l.old,
        new: l.new,
        text: l.text,
        noNewline: l.noNewline,
        block: changed ? block : -1,
      });
    }
  }
  return lines;
}

export function blocksOf(lines: readonly Line[]): Block[] {
  const blocks: Block[] = [];
  for (const line of lines) {
    if (line.block < 0) continue;
    const last = blocks[line.block];
    blocks[line.block] = last ? { ...last, to: line.at } : { id: line.block, from: line.at, to: line.at };
  }
  return blocks;
}

/** Where a piece of the diff starts and ends among the lines. */
function pieces(diff: FileDiff): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let at = 0;
  for (const hunk of diff.hunks) {
    if (hunk.lines.length > 0) out.push({ from: at, to: at + hunk.lines.length - 1 });
    at += hunk.lines.length;
  }
  return out;
}

/** A run of unchanged lines that is folded away: lines `from` to `to`. */
export interface Fold {
  readonly id: number;
  readonly from: number;
  readonly to: number;
}

/**
 * The runs of unchanged lines longer than what is kept around a change. One hidden line is shown, not
 * folded: its row would be as high as the line.
 */
export function foldRuns(lines: readonly Line[], diff: FileDiff, keep = KEEP): Fold[] {
  const folds: Fold[] = [];
  for (const piece of pieces(diff)) {
    let start = -1;
    for (let i = piece.from; i <= piece.to + 1; i++) {
      const unchanged = i <= piece.to && lines[i]?.kind === 'context';
      if (unchanged) {
        if (start < 0) start = i;
        continue;
      }
      if (start < 0) continue;
      const end = i - 1;
      const from = start === piece.from ? start : start + keep;
      const to = end === piece.to ? end : end - keep;
      const first = lines[from];
      if (first && to - from + 1 >= 2) folds.push({ id: first.old ?? first.at, from, to });
      start = -1;
    }
  }
  return folds;
}

/** Unchanged lines between two pieces that were not read. */
function gapBetween(diff: FileDiff, i: number): number {
  const before = diff.hunks[i - 1];
  const after = diff.hunks[i];
  if (!before || !after) return 0;
  const last = before.lines.findLast((l) => l.old !== null)?.old ?? before.oldStart - 1;
  return Math.max(0, after.oldStart - last - 1);
}

export interface RowsOptions {
  layout: 'unified' | 'split';
  /** The folds that were opened, by id. */
  open: ReadonlySet<number>;
  /** The diff holds the whole file: its runs of unchanged lines can fold and open. */
  whole: boolean;
  keep?: number;
}

/** The rows a diff shows. */
export function rowsOf(diff: FileDiff, lines: readonly Line[], o: RowsOptions): Row[] {
  const rows: Row[] = [];
  if (diff.from !== null && diff.from !== diff.path) rows.push({ kind: 'note', note: 'renamed' });
  if (diff.oldMode !== null && diff.newMode !== null && diff.oldMode !== diff.newMode)
    rows.push({ kind: 'note', note: 'mode' });
  const folds = o.whole ? foldRuns(lines, diff, o.keep) : [];
  const foldAt = new Map(folds.map((f) => [f.from, f]));
  const starts = new Set(pieces(diff).map((p) => p.from));
  let piece = 0;
  let left: Line[] = [];
  let right: Line[] = [];
  const flush = () => {
    if (o.layout === 'unified') return;
    for (let i = 0; i < Math.max(left.length, right.length); i++)
      rows.push({ kind: 'pair', left: left[i] ?? null, right: right[i] ?? null });
    left = [];
    right = [];
  };
  const push = (line: Line) => {
    if (o.layout === 'unified') {
      rows.push({ kind: 'line', line });
      return;
    }
    if (line.kind === 'del') left.push(line);
    else if (line.kind === 'add') right.push(line);
    else {
      flush();
      rows.push({ kind: 'pair', left: line, right: line });
    }
  };
  for (let i = 0; i < lines.length; i++) {
    if (starts.has(i)) {
      flush();
      const gap = piece > 0 ? gapBetween(diff, piece) : 0;
      if (piece > 0) rows.push({ kind: 'fold', id: -piece, count: gap, open: false, openable: false });
      piece++;
    }
    const fold = foldAt.get(i);
    if (fold) {
      flush();
      const open = o.open.has(fold.id);
      rows.push({ kind: 'fold', id: fold.id, count: fold.to - fold.from + 1, open, openable: true });
      if (!open) {
        i = fold.to;
        continue;
      }
    }
    const line = lines[i];
    if (line) push(line);
  }
  flush();
  if (diff.truncated) rows.push({ kind: 'note', note: 'truncated' });
  return rows;
}

/** Columns a tab moves to the next multiple of. */
export const TAB = 8;

/** How wide a text is in columns of the code font: tabs, wide letters and hidden characters' tokens. */
export function columnsOf(text: string, hidden: (cp: number) => boolean): number {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (ch === '\t') n += TAB - (n % TAB);
    else if (hidden(cp)) n += 11;
    else if (wide(cp)) n += 2;
    else n += 1;
  }
  return n;
}

/** East Asian wide and full-width letters, and pictographs. */
function wide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

/** The widest line of a diff in columns, so the tints reach as far as the longest line. */
export function widthOf(lines: readonly Line[], hidden: (cp: number) => boolean): number {
  let most = 0;
  for (const line of lines) {
    // A letter is at most eleven columns wide: a line that cannot be the widest is not counted.
    if (line.text.length * 11 <= most) continue;
    most = Math.max(most, columnsOf(line.text, hidden));
  }
  return most;
}
