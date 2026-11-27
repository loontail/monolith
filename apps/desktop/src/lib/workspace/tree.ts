// The Files tree's model (files-editor.md 2.1): the visible rows of a lazily listed folder tree, the
// ghosts of deleted files git still tracks, the names a file operation accepts before asking the
// core, Duplicate's name, where tabs go after a rename or move, and the keys' moves. Pure functions,
// so the tree is tested without a window. The core's guard has the last word on every name and path.

import type { FsEntry } from '$lib/ipc/bindings';

/** An entry of a listing, or a deleted file git still tracks (a ghost). */
export type TreeEntry = FsEntry & { ghost?: true };

export interface Folder {
  status: 'loading' | 'ok' | 'failed';
  entries: TreeEntry[];
  truncated: boolean;
}

export type Note = 'loading' | 'failed' | 'truncated';

export type Row =
  | { kind: 'entry'; path: string; entry: TreeEntry; depth: number }
  | { kind: 'note'; path: string; folder: string; depth: number; note: Note }
  | { kind: 'edit'; path: string; depth: number };

/** Where the inline name box is: a new entry in `parent`, or a rename of `path`. */
export type Editing = { mode: 'newFile' | 'newFolder'; parent: string } | { mode: 'rename'; path: string };

/** The save path writes temp files beside the file for a moment; the tree never lists them. */
export const isTemp = (name: string): boolean => /\.monolith-tmp$/iu.test(name);
/** Git's own folder is not the project's files. */
const isGit = (name: string): boolean => name.toLowerCase() === '.git';

export const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);
export const parentOf = (path: string): string =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const depthOf = (path: string): number => (path === '' ? 0 : path.split('/').length - 1);

const names = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Folders first, then names, case aside and numbers by value (`a2` before `a10`). */
export function compareEntries(
  a: Pick<FsEntry, 'name' | 'isDir'>,
  b: Pick<FsEntry, 'name' | 'isDir'>,
): number {
  return Number(b.isDir) - Number(a.isDir) || names.compare(a.name, b.name);
}

/** A listing as the tree shows it: sorted, without `.git` and the save path's temp files. */
export function sortEntries(entries: readonly FsEntry[]): FsEntry[] {
  return entries.filter((e) => !isTemp(e.name) && !isGit(e.name)).sort(compareEntries);
}

/** The listing with the deleted files git still tracks, by name, in their sorted place. */
export function mergeGhosts(entries: readonly TreeEntry[], deleted: readonly string[]): TreeEntry[] {
  if (deleted.length === 0) return entries as TreeEntry[];
  const here = new Set(entries.map((e) => e.name.toLowerCase()));
  const ghosts: TreeEntry[] = deleted
    .filter((name) => !here.has(name.toLowerCase()))
    .map((name) => ({
      name,
      isDir: false,
      size: 0,
      mtimeMs: 0,
      kind: 'binary',
      link: null,
      ignored: false,
      hidden: false,
      ghost: true,
    }));
  return ghosts.length === 0 ? (entries as TreeEntry[]) : [...entries, ...ghosts].sort(compareEntries);
}

/**
 * The rows on screen: open folders' entries in order, with the name box where it goes; `ghosts`
 * names the deleted files of a folder.
 */
export function flatten(
  folders: ReadonlyMap<string, Folder>,
  open: ReadonlySet<string>,
  editing: Editing | null = null,
  ghosts: (folder: string) => readonly string[] = () => [],
): Row[] {
  const rows: Row[] = [];
  const walk = (path: string, depth: number) => {
    const folder = folders.get(path);
    if (editing && editing.mode !== 'rename' && editing.parent === path)
      rows.push({ kind: 'edit', path: join(path, ''), depth });
    if (!folder || folder.status === 'loading') {
      if (depth > 0)
        rows.push({ kind: 'note', path: `${path}\u0000loading`, folder: path, depth, note: 'loading' });
      return;
    }
    if (folder.status === 'failed') {
      if (depth > 0)
        rows.push({ kind: 'note', path: `${path}\u0000failed`, folder: path, depth, note: 'failed' });
      return;
    }
    for (const entry of mergeGhosts(folder.entries, ghosts(path))) {
      const child = join(path, entry.name);
      if (editing?.mode === 'rename' && editing.path === child)
        rows.push({ kind: 'edit', path: child, depth });
      else rows.push({ kind: 'entry', path: child, entry, depth });
      if (entry.isDir && open.has(child)) walk(child, depth + 1);
    }
    if (folder.truncated)
      rows.push({ kind: 'note', path: `${path}\u0000truncated`, folder: path, depth, note: 'truncated' });
  };
  walk('', 0);
  return rows;
}

/** The folders that lead to `path`, the top first ("a", "a/b" for "a/b/c"). */
export function ancestorsOf(path: string): string[] {
  const parts = path.split('/');
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
}

/**
 * Why a name cannot be used, or null: the characters and endings Windows refuses (the core also
 * refuses device names, protected names and guarded files).
 */
export function nameProblem(name: string): 'empty' | 'invalid' | null {
  if (!name.trim()) return 'empty';
  if (name === '.' || name === '..') return 'invalid';
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|\u0000-\u001f\u007f]/u.test(name) || /[. ]$/u.test(name)) return 'invalid';
  return null;
}

/**
 * A file agents read as they start (`.mcp.json`, `.claude/settings.json` and `settings.local.json`) or
 * the machine's managed settings: nothing here renames, moves or deletes it (files-editor.md 2.13),
 * as the core's `is_view_only` refuses it.
 */
export function isViewOnly(path: string): boolean {
  const parts = path.toLowerCase().split('/');
  const last = parts.at(-1) ?? '';
  const guarded =
    last === '.mcp.json' ||
    (parts.at(-2) === '.claude' && (last === 'settings.json' || last === 'settings.local.json'));
  const managed =
    last === 'managed-settings.json' || last === 'managed-mcp.json' || parts.includes('managed-settings.d');
  return guarded || managed;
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

/** Ctrl A: the entries beside `path` in its folder. */
export function siblingsOf(rows: readonly Row[], path: string): string[] {
  const parent = parentOf(path).toLowerCase();
  return rows
    .filter((r) => r.kind === 'entry' && !r.entry.ghost && parentOf(r.path).toLowerCase() === parent)
    .map((r) => r.path);
}

/**
 * Typing in the tree: the next visible entry after `from` whose name starts with `typed` (case
 * aside), wrapping; null when none does. Repeating one letter walks the names that start with it.
 */
export function typeAhead(rows: readonly Row[], from: string | null, typed: string): string | null {
  const entries = rows.filter((r): r is Extract<Row, { kind: 'entry' }> => r.kind === 'entry');
  if (entries.length === 0 || typed === '') return null;
  const lower = typed.toLowerCase();
  const same = [...lower].every((c) => c === lower[0]);
  const at = entries.findIndex((r) => r.path === from);
  // A longer text first looks at the row it stands on; one letter again moves on.
  const start = lower.length > 1 && !same ? Math.max(0, at) : at + 1;
  const want = same && lower.length > 1 ? (lower[0] ?? '') : lower;
  for (let i = 0; i < entries.length; i++) {
    const row = entries[(start + i) % entries.length];
    if (row && row.entry.name.toLowerCase().startsWith(want)) return row.path;
  }
  return null;
}
