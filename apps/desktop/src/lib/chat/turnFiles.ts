// The files a turn changed ("Changed files" under its answer, docs/design/redesign/chat.md 2.6,
// files-editor.md 5.4): its finished edits and writes, its agents' too, by file in the order first
// touched, each change one hunk of the CLI's own patch (`structuredPatch`). The numbers are the
// turn's own patches, not the repository's. Pure functions over plain data.
//
// An Edit's or a Write's hunks come from its structured result. Without one (a hook-only chat)
// an Edit's or a MultiEdit's own strings stand in. A file a Write created is one change.
// NotebookEdits, cut patches and writes without a patch have nothing to show.

import type { Value } from '$lib/ipc/client';
import { normPath } from '$lib/workspace/agents';
import { editFacts, firstChangedLine, type Hunk, patchCounts, patchOf } from './cards';
import type { StructuredResult } from './events';
import type { ToolItem } from './timeline.svelte';
import { totalCounts } from './tools';

export interface TurnChange {
  /** `<tool use id>#<n>`: unique in its chat. */
  readonly id: string;
  readonly toolKey: string;
  /**
   * `hunk`: lines of a patch. `created`: a file a Write created (the hunk is its text).
   * `opaque`: no patch to show.
   */
  readonly kind: 'hunk' | 'created' | 'opaque';
  readonly hunk: Hunk | null;
  readonly added: number;
  readonly removed: number;
}

export interface TurnFile {
  /** As the tool named it. */
  readonly path: string;
  /** `normPath(path)`. */
  readonly key: string;
  readonly changes: TurnChange[];
  readonly added: number;
  readonly removed: number;
  /** A Write of this turn created it. */
  readonly created: boolean;
}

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

/** Lines of a tool's string (an Edit's `old_string`), without their breaks. */
const linesOf = (s: string): string[] => (s === '' ? [] : s.split(/\r\n|\n|\r/u));

function counts(lines: readonly string[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.startsWith('+')) added++;
    else if (l.startsWith('-')) removed++;
  }
  return { added, removed };
}

function change(toolKey: string, n: number, kind: TurnChange['kind'], hunk: Hunk | null): TurnChange {
  const c = hunk ? counts(hunk.lines) : { added: 0, removed: 0 };
  return { id: `${toolKey}#${n}`, toolKey, kind, hunk, ...c };
}

/** A change from an Edit's own strings: the old lines, then the new ones, without line numbers. */
function stringChange(toolKey: string, n: number, oldString: string, newString: string): TurnChange {
  const removed = linesOf(oldString).map((l) => `-${l}`);
  const added = linesOf(newString).map((l) => `+${l}`);
  return change(toolKey, n, 'hunk', {
    oldStart: 0,
    oldLines: removed.length,
    newStart: 0,
    newLines: added.length,
    lines: [...removed, ...added],
  });
}

/** The file an edit names: its input's `file_path` or `notebook_path`, else its result's. */
export function editPath(edit: EditLike): string | null {
  const input = obj(edit.input);
  const fromInput = str(input?.file_path) ?? str(input?.notebook_path);
  if (fromInput?.trim()) return fromInput;
  const fromResult = str(obj(edit.result?.structured)?.filePath);
  return fromResult?.trim() ? fromResult : null;
}

/** One edit's changes, in its patch's order. */
export function editChanges(edit: EditLike): TurnChange[] {
  const structured = edit.result?.structured ?? null;
  const facts = editFacts(structured);
  const input = obj(edit.input);
  if (facts?.created || (edit.name === 'Write' && !structured && input)) {
    const content = str(input?.content);
    const lines = content === null ? [] : linesOf(content.replace(/(\r\n|\n|\r)$/u, '')).map((l) => `+${l}`);
    const hunk = { oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines };
    return [change(edit.key, 0, facts?.created ? 'created' : 'opaque', hunk)];
  }
  const hunks = patchOf(structured);
  if (hunks && !facts?.cut) return hunks.map((h, i) => change(edit.key, i, 'hunk', h));
  if (!structured && input && input.replace_all !== true) {
    if (edit.name === 'Edit') {
      const o = str(input.old_string);
      const n = str(input.new_string);
      if (o !== null && n !== null && o !== '' && n !== '') return [stringChange(edit.key, 0, o, n)];
    }
    if (edit.name === 'MultiEdit' && Array.isArray(input.edits)) {
      const parts = input.edits.map((e) => obj(e));
      const ok = parts.every((e) => e && e.replace_all !== true && str(e.old_string) && str(e.new_string));
      if (ok && parts.length > 0)
        return parts.map((e, i) =>
          stringChange(edit.key, i, str(e?.old_string) ?? '', str(e?.new_string) ?? ''),
        );
    }
  }
  return [change(edit.key, 0, 'opaque', null)];
}

/**
 * The first line of the file the turn changed, by its patches' numbers (the top-most of them); null
 * when none has numbers (an Edit's own strings).
 */
export function firstLine(file: Pick<TurnFile, 'changes'>): number | null {
  let first: number | null = null;
  for (const { hunk } of file.changes) {
    if (!hunk || hunk.newStart <= 0) continue;
    const line = firstChangedLine([hunk]);
    if (line !== null && line > 0 && (first === null || line < first)) first = line;
  }
  return first;
}

/**
 * What the turn wrote first into the file, for changes without line numbers (an Edit's own strings):
 * the text of the first line it added that is not blank; the editor finds its line.
 */
export function firstAdded(file: Pick<TurnFile, 'changes'>): string | null {
  for (const { hunk } of file.changes) {
    const line = hunk?.lines.find((l) => l.startsWith('+') && l.slice(1).trim() !== '');
    if (line) return line.slice(1);
  }
  return null;
}

/** The lines an edit added and removed, for its step: the CLI's own patch, else what the call proposed. */
export function editCounts(edit: ToolItem): { added: number; removed: number } {
  const structured = edit.result?.structured;
  const hunks = patchOf(structured);
  if (hunks && !editFacts(structured)?.cut) return patchCounts(hunks);
  return edit.diffs ? totalCounts(edit.diffs) : { added: 0, removed: 0 };
}

/** The files a turn's finished edits changed, in the order first edited. */
export function turnFiles(edits: readonly EditLike[]): TurnFile[] {
  // Local bookkeeping inside a pure function.
  const files = new Map<string, { path: string; changes: TurnChange[]; created: boolean }>();
  for (const edit of edits) {
    const path = editPath(edit);
    if (!path) continue;
    const key = normPath(path);
    let f = files.get(key);
    if (!f) {
      f = { path, changes: [], created: false };
      files.set(key, f);
    }
    const list = editChanges(edit);
    if (list.some((c) => c.kind === 'created')) f.created = true;
    f.changes.push(...list);
  }
  return [...files].map(([key, f]) => ({
    path: f.path,
    key,
    changes: f.changes,
    added: f.changes.reduce((n, c) => n + c.added, 0),
    removed: f.changes.reduce((n, c) => n + c.removed, 0),
    created: f.created,
  }));
}
