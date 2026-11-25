// A file's diff as the core reads it (W4-04): its hunks in the shape the chat's patch cards use,
// then rows with old and new line numbers. Text only; nothing here is rendered as HTML.

import { patchRows, type Hunk, type PatchRow } from '$lib/chat/cards';
import type { FileDiff } from './api';

const MARK = { context: ' ', add: '+', del: '-' } as const;

/** The hunks of a diff, each line with its mark. */
export function hunksOf(diff: FileDiff): Hunk[] {
  return diff.hunks.map((h) => ({
    oldStart: h.oldStart,
    oldLines: h.lines.filter((l) => l.kind !== 'add').length,
    newStart: h.newStart,
    newLines: h.lines.filter((l) => l.kind !== 'del').length,
    lines: h.lines.flatMap((l) => {
      const line = `${MARK[l.kind]}${l.text}`;
      return l.noNewline ? [line, '\\ No newline at end of file'] : [line];
    }),
  }));
}

/** The rows to draw, hunk headers included. */
export function diffRows(diff: FileDiff): PatchRow[] {
  return patchRows(hunksOf(diff));
}

/** Lines added and removed. */
export function diffCounts(diff: FileDiff): { added: number; removed: number } {
  const lines = diff.hunks.flatMap((h) => h.lines);
  return {
    added: lines.filter((l) => l.kind === 'add').length,
    removed: lines.filter((l) => l.kind === 'del').length,
  };
}

/** What changed besides the lines: the file's mode. */
export function diffNotes(diff: FileDiff): string[] {
  const { oldMode, newMode } = diff;
  return oldMode && newMode && oldMode !== newMode ? [`${oldMode} → ${newMode}`] : [];
}
