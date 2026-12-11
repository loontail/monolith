// The rows of a chat's diffs (DiffBlock.svelte): a finished edit's patch with the file's own line
// numbers, and a proposed edit, whose unchanged stretches are folded.

import { patchRows, type Hunk } from '$lib/chat/cards';
import type { DiffRow, DiffLine as TextLine } from '$lib/cards/diff';
import type { DiffLine } from '@monolith/design-system';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';

/** A patch; between its parts stands where the next one starts. */
export function patchLines(hunks: readonly Hunk[]): DiffLine[] {
  return patchRows(hunks).filter((row, i) => row.kind !== 'hunk' || i > 0);
}

/**
 * A proposed edit: `lines` with the unchanged stretches that `rows` folds, but for the ones opened
 * (by the line they start at).
 */
export function proposedLines(
  rows: readonly DiffRow[],
  lines: readonly TextLine[],
  unfolded: ReadonlySet<number>,
  t: (key: MessageKey, params?: Params) => string,
): DiffLine[] {
  const out: DiffLine[] = [];
  let at = 0;
  const line = ({ kind, text }: TextLine): DiffLine => ({ kind, old: null, new: null, text });
  for (const row of rows) {
    if (row.kind !== 'gap') {
      out.push(line(row));
      at += 1;
      continue;
    }
    if (unfolded.has(at)) for (const hidden of lines.slice(at, at + row.count)) out.push(line(hidden));
    else
      out.push({ kind: 'fold', from: at, count: row.count, text: t('work.unchanged', { count: row.count }) });
    at += row.count;
  }
  return out;
}
