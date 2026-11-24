// A file's unified diff as git printed it (W4-04): its header facts and its hunks, read
// into the `Hunk` shape the chat's patch cards use, then rows with old and new line
// numbers. Text only; nothing here is rendered as HTML.

import { patchRows, type Hunk, type PatchRow } from '$lib/chat/cards';

export interface ParsedDiff {
  /** The old and new paths of a rename or copy. */
  renamedFrom: string | null;
  newFile: boolean;
  deleted: boolean;
  /** git said "Binary files … differ". */
  binary: boolean;
  /** Mode changes and similar header lines worth showing. */
  notes: string[];
  hunks: Hunk[];
  /** A combined diff (`@@@`, a conflict) is shown as plain lines. */
  plain: string[] | null;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;

/** Reads one file's diff (`diff --git …` through its last hunk). */
export function parseDiff(text: string): ParsedDiff {
  const out: ParsedDiff = {
    renamedFrom: null,
    newFile: false,
    deleted: false,
    binary: false,
    notes: [],
    hunks: [],
    plain: null,
  };
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  let hunk: Hunk | null = null;
  for (const line of lines) {
    if (hunk) {
      const mark = line[0];
      if (mark === ' ' || mark === '+' || mark === '-' || mark === '\\') {
        hunk.lines.push(line);
        continue;
      }
      if (line === '') {
        // An empty context line some tools strip to nothing.
        hunk.lines.push(' ');
        continue;
      }
      hunk = null;
    }
    const m = HUNK.exec(line);
    if (m) {
      hunk = {
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
        lines: [],
      };
      out.hunks.push(hunk);
      continue;
    }
    if (line.startsWith('@@@')) {
      out.plain = lines.slice(lines.indexOf(line));
      break;
    }
    if (line.startsWith('rename from ') || line.startsWith('copy from ')) {
      out.renamedFrom = line.slice(line.indexOf(' from ') + 6);
    } else if (line.startsWith('new file')) {
      out.newFile = true;
    } else if (line.startsWith('deleted file')) {
      out.deleted = true;
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      out.binary = true;
    } else if (line.startsWith('old mode ') || line.startsWith('new mode ')) {
      out.notes.push(line);
    }
  }
  return out;
}

/** The rows to draw, hunk headers included. */
export function diffRows(diff: ParsedDiff): PatchRow[] {
  if (diff.plain) return diff.plain.map((text) => ({ kind: 'context', old: null, new: null, text }));
  return patchRows(diff.hunks);
}

/** Lines added and removed. */
export function diffCounts(diff: ParsedDiff): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const h of diff.hunks)
    for (const l of h.lines) {
      if (l.startsWith('+')) added++;
      else if (l.startsWith('-')) removed++;
    }
  return { added, removed };
}
