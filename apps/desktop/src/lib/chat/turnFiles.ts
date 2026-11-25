// The files a turn changed ("Changed files" under its answer, docs/design/redesign/chat.md 2.6): its
// finished edits and writes, its agents' too, by file in the order first touched. The numbers are
// the turn's own patches, not the repository's.

import type { Value } from '$lib/ipc/client';
import { normPath } from '$lib/workspace/agents';
import { editFacts, firstChangedLine, patchCounts, patchOf } from './cards';
import type { ToolItem } from './timeline.svelte';
import { totalCounts } from './tools';

export interface TurnFile {
  /** As the tool named it. */
  path: string;
  /** The same for every spelling of it. */
  key: string;
  status: 'A' | 'M';
  added: number;
  removed: number;
  /** The first line the turn's first edit of it changed, when its patch says. */
  line: number | null;
}

/** The file an edit names: its input's `file_path` or `notebook_path`, else its result's. */
export function editPath(edit: Pick<ToolItem, 'input' | 'result'>): string | null {
  const obj = (v: Value | undefined) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const input = obj(edit.input);
  const path = [input?.file_path, input?.notebook_path, obj(edit.result?.structured as Value)?.filePath].find(
    (p) => typeof p === 'string' && p.trim() !== '',
  );
  return typeof path === 'string' ? path : null;
}

/** The lines an edit added and removed: the CLI's own patch, else what the call proposed. */
export function editCounts(edit: ToolItem): { added: number; removed: number } {
  const structured = edit.result?.structured;
  const hunks = patchOf(structured);
  if (hunks && !editFacts(structured)?.cut) return patchCounts(hunks);
  return edit.diffs ? totalCounts(edit.diffs) : { added: 0, removed: 0 };
}

export function turnFiles(edits: readonly ToolItem[]): TurnFile[] {
  const files = new Map<string, TurnFile>();
  for (const edit of edits) {
    const path = editPath(edit);
    if (path === null) continue;
    const key = normPath(path);
    const structured = edit.result?.structured;
    const { added, removed } = editCounts(edit);
    const known = files.get(key);
    if (known) {
      known.added += added;
      known.removed += removed;
      known.line ??= firstChangedLine(patchOf(structured));
      continue;
    }
    files.set(key, {
      path,
      key,
      // A write without a result of a known shape made its file, as far as it can be told.
      status: editFacts(structured)?.created || (edit.name === 'Write' && !structured) ? 'A' : 'M',
      added,
      removed,
      line: firstChangedLine(patchOf(structured)),
    });
  }
  return [...files.values()];
}
