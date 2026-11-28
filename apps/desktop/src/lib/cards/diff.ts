// Line diffs for edit-like permission cards (a proposed edit shown as a diff
// built from the full tool_input). Only the strings in the request are compared; the file
// on disk is never read. Everything is rendered as text.
//
// The main thread never runs a big comparison: above MAX_SYNC_CELLS line pairs an
// interactive view gets a plain line diff (old lines out, new lines in) at once, and the
// longest common subsequence, up to MAX_DIFF_CELLS, is computed in a worker
// (lib/diff/worker.ts) that refines the view when it is done. A permission card shows DIFF_ROW_CAP
// rows until the user asks for all of them; an opened step of the transcript draws them all.

import type { Value } from '$lib/ipc/client';

export type DiffKind = 'context' | 'add' | 'del';

export interface DiffLine {
  kind: DiffKind;
  text: string;
}

/** A run of unchanged lines folded away in the view. */
export interface DiffGap {
  kind: 'gap';
  count: number;
}

export type DiffRow = DiffLine | DiffGap;

/** Above this many line pairs no comparison runs at all, not even in the worker. */
export const MAX_DIFF_CELLS = 4_000_000;
/** Above this many line pairs the main thread shows a plain line diff (the worker refines it). */
export const MAX_SYNC_CELLS = 200_000;
/** Rows a permission card's diff shows before "Show all". */
export const DIFF_ROW_CAP = 400;

export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** A minimal line diff (longest common subsequence), unchanged lines as context. */
export function diffLines(oldText: string, newText: string, maxCells = MAX_SYNC_CELLS): DiffLine[] {
  return lineDiff(oldText, newText, maxCells).lines;
}

export interface LineDiff {
  lines: DiffLine[];
  /** The changed middle was too big for `maxCells`: old lines out, new lines in. */
  plain: boolean;
  /** Line pairs of the changed middle (what a comparison costs). */
  cells: number;
}

/** `diffLines` with what it cost and whether it fell back to a plain line diff. */
export function lineDiff(oldText: string, newText: string, maxCells = MAX_SYNC_CELLS): LineDiff {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  // Common prefix and suffix first: most edits touch a few lines in the middle.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const head: DiffLine[] = a.slice(0, start).map((text) => ({ kind: 'context', text }));
  const tail: DiffLine[] = a.slice(endA).map((text) => ({ kind: 'context', text }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const cells = midA.length * midB.length;
  const plain = cells > maxCells;
  const mid = lcsDiff(midA, midB, maxCells);
  return { lines: head.concat(mid, tail), plain, cells };
}

function lcsDiff(a: string[], b: string[], maxCells: number): DiffLine[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ kind: 'add', text }));
  if (m === 0) return a.map((text) => ({ kind: 'del', text }));
  if (n * m > maxCells) {
    return [
      ...a.map((text): DiffLine => ({ kind: 'del', text })),
      ...b.map((text): DiffLine => ({ kind: 'add', text })),
    ];
  }
  // lengths[i][j] = LCS length of a[i..] and b[j..], one flat array.
  const width = m + 1;
  const lengths = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[i * width + j] =
        a[i] === b[j]
          ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'context', text: a[i] as string });
      i++;
      j++;
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) {
      out.push({ kind: 'del', text: a[i++] as string });
    } else {
      out.push({ kind: 'add', text: b[j++] as string });
    }
  }
  while (i < n) out.push({ kind: 'del', text: a[i++] as string });
  while (j < m) out.push({ kind: 'add', text: b[j++] as string });
  return out;
}

/** Folds unchanged runs longer than 2 × `context` lines into gaps. */
export function foldContext(lines: readonly DiffLine[], context = 3): DiffRow[] {
  const out: DiffRow[] = [];
  let run: DiffLine[] = [];
  const flush = (atStart: boolean, atEnd: boolean) => {
    const keepHead = atStart ? 0 : context;
    const keepTail = atEnd ? 0 : context;
    if (run.length > keepHead + keepTail + 1) {
      out.push(...run.slice(0, keepHead));
      out.push({ kind: 'gap', count: run.length - keepHead - keepTail });
      out.push(...run.slice(run.length - keepTail));
    } else out.push(...run);
    run = [];
  };
  let seenChange = false;
  for (const line of lines) {
    if (line.kind === 'context') {
      run.push(line);
      continue;
    }
    flush(!seenChange, false);
    seenChange = true;
    out.push(line);
  }
  flush(!seenChange, true);
  return seenChange ? out : [...lines];
}

export interface DiffCounts {
  added: number;
  removed: number;
}

export function diffCounts(lines: readonly DiffLine[]): DiffCounts {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === 'add') added++;
    else if (line.kind === 'del') removed++;
  }
  return { added, removed };
}

/** One edit of a file as the card shows it. */
export interface EditDiff {
  file: string;
  /** Which edit of a MultiEdit (1-based), when there are several. */
  index: number | null;
  /** Write: the whole new content (the old file is not known). */
  whole: boolean;
  replaceAll: boolean;
  lines: DiffLine[];
  /** Shown as a plain line diff: too big to compare on the main thread. */
  plain?: boolean;
  /** The texts the worker compares to refine a plain diff (null: nothing to refine). */
  refine?: { old: string; new: string } | null;
}

/** One edit's diff: compared at once when small, else plain with the texts to refine. */
function editOf(
  file: string,
  index: number | null,
  whole: boolean,
  replaceAll: boolean,
  oldText: string,
  newText: string,
): EditDiff {
  const d = lineDiff(oldText, newText);
  const refine = d.plain && d.cells <= MAX_DIFF_CELLS ? { old: oldText, new: newText } : null;
  return { file, index, whole, replaceAll, lines: d.lines, plain: d.plain, refine };
}

const str = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);
const obj = (v: Value | undefined): Record<string, Value> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;

/** The diffs of an edit-like tool input (Edit, MultiEdit, Write), or null for other tools. */
export function editDiffs(tool: string, input: Value): EditDiff[] | null {
  const fields = obj(input);
  if (!fields) return null;
  const file = str(fields.file_path) ?? str(fields.path) ?? '';
  if (tool === 'Edit') {
    const oldText = str(fields.old_string);
    const newText = str(fields.new_string);
    if (oldText === null || newText === null) return null;
    return [editOf(file, null, false, fields.replace_all === true, oldText, newText)];
  }
  if (tool === 'MultiEdit') {
    const edits = Array.isArray(fields.edits) ? fields.edits : null;
    if (!edits || edits.length === 0) return null;
    const out: EditDiff[] = [];
    for (const [i, raw] of edits.entries()) {
      const edit = obj(raw);
      const oldText = str(edit?.old_string);
      const newText = str(edit?.new_string);
      if (!edit || oldText === null || newText === null) return null;
      out.push(
        editOf(file, edits.length > 1 ? i + 1 : null, false, edit.replace_all === true, oldText, newText),
      );
    }
    return out;
  }
  if (tool === 'Write') {
    const content = str(fields.content);
    if (content === null) return null;
    return [editOf(file, null, true, false, '', content)];
  }
  return null;
}
