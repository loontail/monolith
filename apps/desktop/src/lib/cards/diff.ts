// Line diffs for edit-like permission cards (brief 8.4: "a proposed edit shown as a diff
// built from the full tool_input"). Only the strings in the request are compared; the file
// on disk is never read. Everything is rendered as text.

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

/** Above this many line pairs the diff is not computed: old lines out, new lines in. */
export const MAX_DIFF_CELLS = 4_000_000;

export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** A minimal line diff (longest common subsequence), unchanged lines as context. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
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
  return [...head, ...lcsDiff(midA, midB), ...tail];
}

function lcsDiff(a: string[], b: string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ kind: 'add', text }));
  if (m === 0) return a.map((text) => ({ kind: 'del', text }));
  if (n * m > MAX_DIFF_CELLS) {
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
    return [
      {
        file,
        index: null,
        whole: false,
        replaceAll: fields.replace_all === true,
        lines: diffLines(oldText, newText),
      },
    ];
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
      out.push({
        file,
        index: edits.length > 1 ? i + 1 : null,
        whole: false,
        replaceAll: edit.replace_all === true,
        lines: diffLines(oldText, newText),
      });
    }
    return out;
  }
  if (tool === 'Write') {
    const content = str(fields.content);
    if (content === null) return null;
    return [{ file, index: null, whole: true, replaceAll: false, lines: diffLines('', content) }];
  }
  return null;
}
