// What a replace in files may change (files-editor.md 2.2): every shown line of every shown file,
// split between the files open in an editor (they change there, as one undoable edit) and the rest
// (the core writes them, each only over the version the search showed). Files that are never
// replaced here are left out and counted: guarded ones, ones that did not decode cleanly, a
// read-only folder's, an editor that cannot be written.

import type { FileVersion, ReplaceFile } from '$lib/ipc/bindings';
import { type FoundFile, pathKey } from './merge';

/** Why a file is not replaced here. */
export type Blocked = 'guarded' | 'lossy' | 'readOnly';

/** A dismissed result: a whole file (`pathKey`), or one line of it. */
export const lineKey = (path: string, line: number): string => `${pathKey(path)}\n${line}`;

export interface PlanInput {
  files: readonly FoundFile[];
  dismissed: ReadonlySet<string>;
  blocked: (file: FoundFile) => Blocked | null;
  /** The file is open in an editor that may be changed. */
  inEditor: (path: string) => boolean;
  /** One file, or one line of it (the row's own Replace). */
  only?: { path: string; line?: number } | null;
}

export interface ReplacePlan {
  disk: ReplaceFile[];
  /** With the disk's version the search read, or null when it read the editor's unsaved text. */
  editors: { path: string; version: FileVersion | null; lines: number[] }[];
  /** Files with shown lines that are not replaced here. */
  leftOut: number;
  /** Matches on the lines that change. */
  matches: number;
}

/** The files a replace changes, and how many it leaves out. */
export function replacePlan({ files, dismissed, blocked, inEditor, only = null }: PlanInput): ReplacePlan {
  const plan: ReplacePlan = { disk: [], editors: [], leftOut: 0, matches: 0 };
  const onlyKey = only ? pathKey(only.path) : null;
  for (const f of files) {
    const key = pathKey(f.path);
    if (dismissed.has(key) || (onlyKey !== null && onlyKey !== key)) continue;
    const lines = f.lines.filter(
      (l) => !dismissed.has(lineKey(f.path, l.line)) && (only?.line === undefined || only.line === l.line),
    );
    if (lines.length === 0) continue;
    const editor = inEditor(f.path);
    // An editor's unsaved text that has no editor any more cannot change.
    if (blocked(f) !== null || (f.overlay && !editor) || (!editor && !f.version)) {
      plan.leftOut++;
      continue;
    }
    const numbers = lines.map((l) => l.line);
    if (editor) plan.editors.push({ path: f.path, version: f.overlay ? null : f.version, lines: numbers });
    else if (f.version) plan.disk.push({ path: f.path, version: f.version, lines: numbers });
    plan.matches += lines.reduce((n, l) => n + l.matches.length, 0);
  }
  return plan;
}

/** Files the plan changes. */
export const planFiles = (plan: ReplacePlan): number => plan.disk.length + plan.editors.length;
