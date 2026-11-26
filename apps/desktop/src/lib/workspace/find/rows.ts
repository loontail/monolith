// The rows of the results (files-editor.md 2.2): one windowed list with fixed heights by kind, so a
// list of 20,000 lines places any row by arithmetic. Names come first (while they show), then the
// text results by path: a file's row, its match lines and, with Context, the lines around them with
// a small gap between groups that do not touch. Notes stand at the top (the files changed) or at the
// end (the search stopped, the limit, large files).

import type { ContextLine, QuickOpenItem, SearchLine } from '$lib/ipc/bindings';
import { type FoundFile, pathKey } from './merge';
import { lineKey } from './plan';

export type NoteKind = 'changed' | 'stopped' | 'limit' | 'large' | 'remote';

export type Row =
  | { kind: 'label'; key: string; label: 'names' | 'text' }
  | { kind: 'name'; key: string; item: QuickOpenItem }
  | { kind: 'more'; key: string }
  | { kind: 'file'; key: string; file: FoundFile; open: boolean }
  | { kind: 'line'; key: string; file: FoundFile; line: SearchLine }
  | { kind: 'context'; key: string; file: FoundFile; line: ContextLine }
  | { kind: 'gap'; key: string }
  | { kind: 'note'; key: string; note: NoteKind };

export type RowKind = Row['kind'];

/** Px, by kind. */
export const ROW_HEIGHT: Readonly<Record<RowKind, number>> = {
  label: 28,
  name: 28,
  more: 28,
  file: 28,
  line: 24,
  context: 24,
  gap: 8,
  note: 28,
};

export const rowHeight = (row: Row): number => ROW_HEIGHT[row.kind];

/**
 * The width of a list's line number column (CSS), the same on every row so the lines stay aligned:
 * 34 px, more once the list's largest number has five digits.
 */
export const numberWidth = (largest: number): string => `max(34px, ${String(largest).length}ch)`;

/** Rows that can be the current one (the keys and the focus walk them). */
export const isStop = (row: Row): boolean =>
  row.kind === 'name' ||
  row.kind === 'more' ||
  row.kind === 'file' ||
  row.kind === 'line' ||
  row.kind === 'note';

export const fileKey = (path: string): string => `f:${pathKey(path)}`;
export const resultKey = (path: string, line: number): string => `l:${lineKey(path, line)}`;

export interface RowsInput {
  /** The name matches to show, or null while names do not show. */
  names: readonly QuickOpenItem[] | null;
  /** More names than these. */
  namesMore: boolean;
  files: readonly FoundFile[];
  /** Folded files, by `pathKey`. */
  collapsed: ReadonlySet<string>;
  /** Dismissed files (`pathKey`) and lines (`lineKey`). */
  dismissed: ReadonlySet<string>;
  /** Context lines show. */
  context: boolean;
  top: readonly NoteKind[];
  end: readonly NoteKind[];
}

/** A file's lines in order: match lines and, with context, the lines around them and the gaps. */
function linesOf(file: FoundFile, shown: readonly SearchLine[], context: boolean): Row[] {
  const out: Row[] = [];
  const at = (n: number) => `${pathKey(file.path)}\n${n}`;
  if (!context || file.context.length === 0) {
    for (const line of shown) out.push({ kind: 'line', key: resultKey(file.path, line.line), file, line });
    return out;
  }
  let i = 0;
  let j = 0;
  let last: number | null = null;
  const ctx = file.context;
  while (i < shown.length || j < ctx.length) {
    const m = shown[i];
    const c = ctx[j];
    const takeMatch = m !== undefined && (c === undefined || m.line <= c.line);
    const n = takeMatch ? (m?.line ?? 0) : (c?.line ?? 0);
    if (last !== null && n > last + 1) out.push({ kind: 'gap', key: `g:${at(n)}` });
    if (takeMatch && m) {
      out.push({ kind: 'line', key: resultKey(file.path, m.line), file, line: m });
      i++;
      // A context line of the same number (it cannot be, but the core is not trusted for it).
      if (c?.line === m.line) j++;
    } else if (c) {
      out.push({ kind: 'context', key: `c:${at(c.line)}`, file, line: c });
      j++;
    }
    last = n;
  }
  return out;
}

export function buildRows(input: RowsInput): Row[] {
  const rows: Row[] = [];
  for (const note of input.top) rows.push({ kind: 'note', key: `n:${note}`, note });
  const names = input.names ?? [];
  const showNames = input.names !== null && names.length > 0;
  if (showNames) {
    rows.push({ kind: 'label', key: 'label:names', label: 'names' });
    for (const item of names) rows.push({ kind: 'name', key: `name:${pathKey(item.path)}`, item });
    if (input.namesMore) rows.push({ kind: 'more', key: 'more' });
  }
  let labelled = false;
  for (const file of input.files) {
    const key = pathKey(file.path);
    if (input.dismissed.has(key)) continue;
    const shown = file.lines.filter((l) => !input.dismissed.has(lineKey(file.path, l.line)));
    if (shown.length === 0) continue;
    if (showNames && !labelled) {
      rows.push({ kind: 'label', key: 'label:text', label: 'text' });
      labelled = true;
    }
    const open = !input.collapsed.has(key);
    rows.push({ kind: 'file', key: fileKey(file.path), file, open });
    if (open) rows.push(...linesOf(file, shown, input.context));
  }
  for (const note of input.end) rows.push({ kind: 'note', key: `n:${note}`, note });
  return rows;
}

/** The top of every row, and the total height last (`length` is rows + 1). */
export function offsets(rows: readonly Row[]): Float64Array {
  const out = new Float64Array(rows.length + 1);
  let y = 0;
  rows.forEach((row, i) => {
    out[i] = y;
    y += rowHeight(row);
  });
  out[rows.length] = y;
  return out;
}

/** The index of the row at `y` (clamped to the rows). */
export function rowAt(tops: Float64Array, y: number): number {
  const n = tops.length - 1;
  if (n <= 0) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((tops[mid] ?? 0) <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The result lines in order, for F4 and Shift F4 (folded files too: going there unfolds them). */
export function results(
  files: readonly FoundFile[],
  dismissed: ReadonlySet<string>,
): { file: FoundFile; line: SearchLine }[] {
  const out: { file: FoundFile; line: SearchLine }[] = [];
  for (const file of files) {
    if (dismissed.has(pathKey(file.path))) continue;
    for (const line of file.lines)
      if (!dismissed.has(lineKey(file.path, line.line))) out.push({ file, line });
  }
  return out;
}
