// The changed files of a commit, a stash or several commits as a tree of their folders, as an
// explorer shows them: folders first, then files, each by name; a folder whose only child is a
// folder is one row with both names ("docs/adr"). Pure: the files in, the rows out.

import type { ChangeEntry } from './api';

interface Folder {
  readonly name: string;
  /** Its path in the checkout, with `/`. */
  readonly path: string;
  readonly folders: Map<string, Folder>;
  readonly files: ChangeEntry[];
}

/** One row of the tree. */
export interface TreeLine {
  /** Unique among the rows: a folder's path, or the file's entry key. */
  readonly key: string;
  readonly depth: number;
  readonly kind: 'folder' | 'file';
  /** What the row shows: a file's name, a folder's (or several joined with `/`). */
  readonly name: string;
  /** A folder's path, what opens and closes it. */
  readonly path: string;
  readonly open: boolean;
  readonly entry: ChangeEntry | null;
}

const folder = (name: string, path: string): Folder => ({ name, path, folders: new Map(), files: [] });

const byName = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }) || (a < b ? -1 : a > b ? 1 : 0);

/** The folders of the files, each with what is in it. */
function rootOf(entries: readonly ChangeEntry[]): Folder {
  const root = folder('', '');
  for (const entry of entries) {
    const parts = entry.path.split('/');
    parts.pop();
    let at = root;
    for (const part of parts) {
      const path = at.path === '' ? part : `${at.path}/${part}`;
      let next = at.folders.get(part);
      if (!next) {
        next = folder(part, path);
        at.folders.set(part, next);
      }
      at = next;
    }
    at.files.push(entry);
  }
  return root;
}

/** A folder and its only child folder are one row, as long as that goes on. */
function joined(f: Folder): Folder {
  let at = f;
  let name = f.name;
  while (at.files.length === 0 && at.folders.size === 1) {
    const [only] = at.folders.values();
    if (!only) break;
    name = `${name}/${only.name}`;
    at = only;
  }
  return at === f ? f : { ...at, name };
}

const fileName = (entry: ChangeEntry): string => entry.path.slice(entry.path.lastIndexOf('/') + 1);

/**
 * The rows of the tree, top to bottom; the folders in `closed` (by path) show without what is in
 * them. `key` names a file's row (the entry's key of the list).
 */
export function treeLines(
  entries: readonly ChangeEntry[],
  closed: ReadonlySet<string>,
  key: (entry: ChangeEntry) => string,
): TreeLine[] {
  const out: TreeLine[] = [];
  const walk = (at: Folder, depth: number) => {
    const folders = [...at.folders.values()].map(joined).sort((a, b) => byName(a.name, b.name));
    for (const f of folders) {
      const open = !closed.has(f.path);
      out.push({
        key: `folder ${f.path}`,
        depth,
        kind: 'folder',
        name: f.name,
        path: f.path,
        open,
        entry: null,
      });
      if (open) walk(f, depth + 1);
    }
    const files = [...at.files].sort((a, b) => byName(fileName(a), fileName(b)));
    for (const entry of files)
      out.push({
        key: key(entry),
        depth,
        kind: 'file',
        name: fileName(entry),
        path: entry.path,
        open: false,
        entry,
      });
  };
  walk(rootOf(entries), 0);
  return out;
}
