// The Files tree's model: the visible rows of a lazily listed folder tree (only what
// the disk lists: git adds no row), the names a file operation accepts before asking the core,
// Duplicate's name, where a drag may drop and what it does there (folders merge, files of the same
// name are replaced), where tabs go after a rename or move, and the keys' moves. Plain functions, so
// the tree is tested without a window. The core's guard has the last word on every name and path.

import type { FsEntry } from '$lib/ipc/bindings';

/** An entry of a listing. */
export type TreeEntry = FsEntry;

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
      if (depth > 0)
        rows.push({ kind: 'note', path: `${path}\u0000loading`, folder: path, depth, note: 'loading' });
      return;
    }
    if (folder.status === 'failed') {
      if (depth > 0)
        rows.push({ kind: 'note', path: `${path}\u0000failed`, folder: path, depth, note: 'failed' });
      return;
    }
    for (const entry of folder.entries) {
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
 * the machine's managed settings: nothing here renames, moves or deletes it,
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

/** An entry of a folder as a move reads it. */
export interface Listed {
  name: string;
  isDir: boolean;
  /** A link or junction: never merged into, never replaced. */
  link?: boolean;
}

/** One move of a drop: an entry to a free name, or a file that takes the place of the one there. */
export interface MoveStep {
  from: string;
  to: string;
  replace: boolean;
}

/** A drop's plan: what moves where, the files it replaces, and what stays where it is. */
export interface MovePlan {
  paths: string[];
  folder: string;
  /** In order: folders before what goes into them. */
  steps: MoveStep[];
  /** The files there that the moved ones replace (the `to` of the replacing steps). */
  replaced: string[];
  /**
   * What stays where it is: its name there is a file with unsaved edits or one agents read as they
   * start, a link, of the other kind (a file and a folder), or what holds the moved entry itself.
   */
  kept: string[];
  /** Dropped folders that went into a folder of their name there: each goes once it is empty. */
  merged: string[];
  /** Where each dropped path lands, as the disk spells it. */
  tops: string[];
}

/**
 * Plans a drop of `paths` into `folder` as Explorer moves: a free name moves; a file of the same name
 * is replaced (the old one to the Recycle Bin); a folder of the same name takes what the dropped
 * folder holds, folder by folder, and is never replaced whole. `list` reads a folder (null: it could
 * not be read); `held` says a file has unsaved edits.
 */
export async function planMove(
  paths: readonly string[],
  folder: string,
  isDir: (path: string) => boolean,
  list: (path: string) => Promise<readonly Listed[] | null>,
  held: (path: string) => boolean = () => false,
): Promise<MovePlan> {
  const plan: MovePlan = {
    paths: [...paths],
    folder,
    steps: [],
    replaced: [],
    kept: [],
    merged: [],
    tops: [],
  };
  const read = new Map<string, Promise<readonly Listed[] | null>>();
  const listing = (path: string) => {
    const key = path.toLowerCase();
    let got = read.get(key);
    if (!got) {
      got = list(path);
      read.set(key, got);
    }
    return got;
  };
  const visit = async (from: string, dir: boolean, into: string): Promise<string> => {
    const name = nameOf(from);
    const there = ((await listing(into)) ?? []).find((e) => e.name.toLowerCase() === name.toLowerCase());
    const to = join(into, there?.name ?? name);
    if (isViewOnly(from)) {
      plan.kept.push(from);
      return to;
    }
    if (!there) {
      plan.steps.push({ from, to, replace: false });
      return to;
    }
    const same = movedPath(to, from, from) !== null || movedPath(from, to, to) !== null;
    if (same || there.link) {
      plan.kept.push(from);
      return to;
    }
    if (dir && there.isDir) {
      const inside = await listing(from);
      if (!inside) {
        plan.kept.push(from);
        return to;
      }
      plan.merged.push(from);
      for (const e of inside) await visit(join(from, e.name), e.isDir && !e.link, to);
      return to;
    }
    if (!dir && !there.isDir && !isViewOnly(to) && !held(to)) {
      plan.steps.push({ from, to, replace: true });
      plan.replaced.push(to);
      return to;
    }
    plan.kept.push(from);
    return to;
  };
  for (const path of paths) plan.tops.push(await visit(path, isDir(path), folder));
  return plan;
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
    .filter((r) => r.kind === 'entry' && parentOf(r.path).toLowerCase() === parent)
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
