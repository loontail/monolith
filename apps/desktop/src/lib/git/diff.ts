// A file's diff as rows (docs/design/redesign/git.md 2.4): the changed lines with what is around them; what
// lies between two changes is a band.

import type { DiffLine } from '$lib/components/ui';
import { visibleText } from '$lib/cards/visibleText';
import { i18n } from '$lib/i18n/index.svelte';
import type { FileDiff } from './api';

export function diffRows(diff: FileDiff): DiffLine[] {
  const rows: DiffLine[] = [];
  const note = (text: string) => rows.push({ kind: 'note', text });
  if (diff.from !== null && diff.from !== diff.path)
    note(i18n.t('git.diff.renamed', { path: visibleText(diff.from) }));
  if (diff.oldMode !== null && diff.newMode !== null && diff.oldMode !== diff.newMode)
    note(i18n.t('git.diff.mode', { from: diff.oldMode, to: diff.newMode }));
  diff.hunks.forEach((hunk, i) => {
    if (i > 0) rows.push({ kind: 'fold', from: hunk.newStart, count: 0 });
    for (const { kind, old, new: now, text } of hunk.lines) rows.push({ kind, old, new: now, text });
  });
  if (diff.truncated) note(i18n.t('git.diff.truncated'));
  return rows;
}
