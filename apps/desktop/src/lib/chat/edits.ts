// What a finished edit or write names and how much it changed, for its step. Pure functions over
// plain data.

import type { Value } from '$lib/ipc/client';
import { editFacts, patchCounts, patchOf } from './cards';
import type { StructuredResult } from './events';
import type { ToolItem } from './timeline.svelte';
import { totalCounts } from './tools';

/** The parts of a finished edit that are read (`ToolItem`). */
export interface EditLike {
  readonly key: string;
  readonly name: string;
  readonly input?: Value | unknown;
  readonly result?: { readonly structured?: StructuredResult | null } | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** The file an edit names: its input's `file_path` or `notebook_path`, else its result's. */
export function editPath(edit: EditLike): string | null {
  const input = obj(edit.input);
  const fromInput = str(input?.file_path) ?? str(input?.notebook_path);
  if (fromInput?.trim()) return fromInput;
  const fromResult = str(obj(edit.result?.structured)?.filePath);
  return fromResult?.trim() ? fromResult : null;
}

/** The lines an edit added and removed, for its step: the CLI's own patch, else what the call proposed. */
export function editCounts(edit: ToolItem): { added: number; removed: number } {
  const structured = edit.result?.structured;
  const hunks = patchOf(structured);
  if (hunks && !editFacts(structured)?.cut) return patchCounts(hunks);
  return edit.diffs ? totalCounts(edit.diffs) : { added: 0, removed: 0 };
}
