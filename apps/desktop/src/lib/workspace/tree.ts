// The Files tree's model (W3-14): the visible rows of a lazily listed folder tree, the
// names a file operation accepts before asking the core, Duplicate's name, and where tabs
// go after a rename or move. Pure functions, so the tree is tested without a window. The
// core's guard has the last word on every name and path.

import type { FsEntry } from '$lib/ipc/bindings';

export interface Folder {
  status: 'loading' | 'ok' | 'failed';
  entries: FsEntry[];
  truncated: boolean;
}

export type Row =
  | { kind: 'entry'; path: string; entry: FsEntry; depth: number }
  | { kind: 'note'; path: string; depth: number; note: 'loading' | 'failed' | 'truncated' | 'empty' }
  | { kind: 'edit'; path: string; depth: number };

/** Where the inline name box is: a new entry in `parent`, or a rename of `path`. */
export type Editing = { mode: 'newFile' | 'newFolder'; parent: string } | { mode: 'rename'; path: string };

/** The save path writes temp files beside the file for a moment; the tree never lists them. */
export const isTemp = (name: string) => /\.dardanus-tmp$/iu.test(name);

export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Folders first, then files, each by name as Explorer sorts them (case-insensitive). */
export function sortEntries(entries: readonly FsEntry[]): FsEntry[] {
  return entries
    .filter((e) => !isTemp(e.name))
    .sort(
      (a, b) =>
        Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
}

/** The rows on screen: open folders' entries in order, with the name box where it goes. */
export function flatten(
  folders: ReadonlyMap<string, Folder>,
  open: ReadonlySet<string>,
  editing: Editing | null = null,
): Row[] {
  const rows: Row[] = [];
  const walk = (path: string, depth: number) => {
    const folder = folders.get(path);
    if (editing && editing.mode !== 'rename' && editing.parent === path)
      rows.push({ kind: 'edit', path: join(path, ''), depth });
    if (!folder || folder.status === 'loading') {
      rows.push({ kind: 'note', path: `${path}\u0000loading`, depth, note: 'loading' });
      return;
    }
    if (folder.status === 'failed') {
      rows.push({ kind: 'note', path: `${path}\u0000failed`, depth, note: 'failed' });
      return;
    }
    if (depth === 0 && folder.entries.length === 0 && !(editing && editing.mode !== 'rename'))
      rows.push({ kind: 'note', path: '\u0000empty', depth, note: 'empty' });
    for (const entry of folder.entries) {
      const child = join(path, entry.name);
      if (editing?.mode === 'rename' && editing.path === child)
        rows.push({ kind: 'edit', path: child, depth });
      else rows.push({ kind: 'entry', path: child, entry, depth });
      if (entry.isDir && open.has(child)) walk(child, depth + 1);
    }
    if (folder.truncated)
      rows.push({ kind: 'note', path: `${path}\u0000truncated`, depth, note: 'truncated' });
  };
  walk('', 0);
  return rows;
}

/**
 * Why a name cannot be used, or null: the characters and endings Windows refuses (the
 * core also refuses device names, protected names and view-only files).
 */
export function nameProblem(name: string): 'empty' | 'invalid' | null {
  if (!name.trim()) return 'empty';
  if (name === '.' || name === '..') return 'invalid';
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|\u0000-\u001f\u007f]/u.test(name) || /[. ]$/u.test(name)) return 'invalid';
  return null;
}

/** "name copy.ext", then "name copy 2.ext" … the first that is not taken. */
export function duplicateName(name: string, taken: ReadonlySet<string>): string {
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  const lower = new Set([...taken].map((n) => n.toLowerCase()));
  for (let n = 1; n < 1000; n++) {
    const candidate = `${base} copy${n > 1 ? ` ${n}` : ''}${ext}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} copy ${Date.now()}${ext}`;
}

/** The new path of `path` after `from` became `to` (itself, or a file inside a moved folder). */
export function movedPath(path: string, from: string, to: string): string | null {
  if (path.toLowerCase() === from.toLowerCase()) return to;
  if (path.toLowerCase().startsWith(`${from.toLowerCase()}/`)) return to + path.slice(from.length);
  return null;
}

/** Whether `paths` may move into `folder`: never into themselves, below themselves, or where they are. */
export function canMoveInto(paths: readonly string[], folder: string): boolean {
  return (
    paths.length > 0 &&
    paths.every((p) => {
      const lp = p.toLowerCase();
      const lf = folder.toLowerCase();
      return lf !== lp && !lf.startsWith(`${lp}/`) && parentOf(p).toLowerCase() !== lf;
    })
  );
}

/** Shift+click: the rows between the anchor and `path`, in screen order. */
export function rangeBetween(rows: readonly Row[], anchor: string, path: string): string[] {
  const paths = rows.filter((r) => r.kind === 'entry').map((r) => r.path);
  const a = paths.indexOf(anchor);
  const b = paths.indexOf(path);
  if (a < 0 || b < 0) return [path];
  return paths.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Drops paths whose folder is also in the list (moving or deleting the folder covers them). */
export function topmost(paths: readonly string[]): string[] {
  const lower = paths.map((p) => p.toLowerCase());
  return paths.filter((p, i) => !lower.some((q, j) => j !== i && (lower[i] ?? '').startsWith(`${q}/`)));
}
