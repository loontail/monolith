// The order of the results (files-editor.md 2.2): by path, folders before the files beside them, case
// aside. The core's threads find files in any order and send them in batches; a batch is sorted
// (it is small) and merged into the list in one pass, so a long list never sorts again.

import type { SearchFile_Serialize } from '$lib/ipc/bindings';

export type FoundFile = SearchFile_Serialize;

/** Folders before the files beside them, then by name, case aside. */
export function comparePaths(a: string, b: string): number {
  const x = a.toLowerCase().split('/');
  const y = b.toLowerCase().split('/');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i] ?? '';
    const q = y[i] ?? '';
    if (p === q) continue;
    const pDir = i < x.length - 1;
    const qDir = i < y.length - 1;
    if (pDir !== qDir) return pDir ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return x.length - y.length;
}

/** A path as results are told apart: case aside, as Windows does. */
export const pathKey = (path: string): string => path.toLowerCase();

/** `list` (sorted) with `batch` merged in; a file already there is replaced by the batch's. */
export function merge(list: readonly FoundFile[], batch: readonly FoundFile[]): FoundFile[] {
  if (batch.length === 0) return list as FoundFile[];
  const sorted = [...batch].sort((a, b) => comparePaths(a.path, b.path));
  const out: FoundFile[] = [];
  let i = 0;
  let j = 0;
  while (i < list.length || j < sorted.length) {
    const a = list[i];
    const b = sorted[j];
    if (a === undefined) {
      if (b) out.push(b);
      j++;
    } else if (b === undefined) {
      out.push(a);
      i++;
    } else {
      const c = comparePaths(a.path, b.path);
      if (c < 0) {
        out.push(a);
        i++;
      } else {
        // Equal: the newer one stands, once.
        out.push(b);
        j++;
        if (c === 0) i++;
      }
    }
  }
  return out;
}

/**
 * The list after a search of just some files: those found again take their old place, new ones go
 * where they sort, and the searched ones that were not found (no match any more) leave.
 */
export function replaceFiles(
  list: readonly FoundFile[],
  found: readonly FoundFile[],
  searched: readonly string[],
): FoundFile[] {
  const gone = new Set(searched.map(pathKey));
  for (const f of found) gone.delete(pathKey(f.path));
  const kept = gone.size === 0 ? list : list.filter((f) => !gone.has(pathKey(f.path)));
  return merge(kept, found);
}
