// The changed files of a checkout as the lists show them: the
// groups, and what staging moves before the core has answered.

import type { FileStatus } from '@monolith/design-system';
import type { ChangeEntry, ChangeGroup, DiffSource } from './api';

/** Staged or unstaged on its way: the paths a click named. */
export interface Move {
  readonly to: 'staged' | 'unstaged';
  readonly paths: readonly string[];
}

const add = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b);

/** What a file that was changed on both sides is after both are one. */
function joined(under: ChangeEntry, over: ChangeEntry): ChangeEntry | null {
  // New and deleted again: nothing is left of it.
  if (under.letter === 'A' && over.letter === 'D') return null;
  const letter = over.letter === 'D' || under.letter === 'M' ? over.letter : under.letter;
  return {
    ...under,
    letter,
    added: add(under.added, over.added),
    removed: add(under.removed, over.removed),
    binary: under.binary || over.binary,
    submodule: over.submodule ?? under.submodule,
  };
}

const byPath = (a: ChangeEntry, b: ChangeEntry): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * `list` with `more` each at its place by path, as git lists them: before the first entry whose path
 * comes after its own. Linear after the sort, so that thousands of files move at once.
 */
function merged(list: readonly ChangeEntry[], more: ChangeEntry[]): ChangeEntry[] {
  more.sort(byPath);
  const out: ChangeEntry[] = [];
  let next = 0;
  for (const e of list) {
    while (next < more.length && e.path > (more[next] as ChangeEntry).path)
      out.push(more[next++] as ChangeEntry);
    out.push(e);
  }
  for (; next < more.length; next++) out.push(more[next] as ChangeEntry);
  return out;
}

function moved(files: readonly ChangeEntry[], { to, paths: named }: Move): ChangeEntry[] {
  const paths = new Set(named);
  const from: ChangeGroup = to === 'staged' ? 'unstaged' : 'staged';
  const going = files.filter((e) => e.group === from && paths.has(e.path));
  if (going.length === 0) return [...files];
  const gone = new Set(going);
  const goingPaths = new Set(going.map((e) => e.path));
  const there = new Map(files.filter((e) => e.group === to).map((e) => [e.path, e]));
  const out = files.filter((e) => !gone.has(e) && !(e.group === to && paths.has(e.path)));
  const arriving: ChangeEntry[] = [];
  // What stays there although its path was named: nothing of it moved.
  for (const [path, e] of there) if (paths.has(path) && !goingPaths.has(path)) arriving.push(e);
  for (const e of going) {
    const known = there.get(e.path);
    // A new file that is not staged any more is not tracked.
    const untracked = to === 'unstaged' && e.letter === 'A';
    const letter = e.untracked ? 'A' : e.letter;
    const plain: ChangeEntry = { ...e, group: to, letter, untracked };
    const one = known ? joined(to === 'staged' ? known : plain, to === 'staged' ? plain : known) : plain;
    if (one) arriving.push({ ...one, group: to });
  }
  const group = merged(
    out.filter((e) => e.group === to),
    arriving,
  );
  const rest = (g: ChangeGroup) => (g === to ? group : out.filter((e) => e.group === g));
  return [...rest('conflict'), ...rest('staged'), ...rest('unstaged')];
}

/** The files with what is on its way already there. */
export function withMoves(files: readonly ChangeEntry[], moves: readonly Move[]): readonly ChangeEntry[] {
  return moves.reduce<readonly ChangeEntry[]>((now, move) => moved(now, move), files);
}

export interface Groups {
  readonly conflicts: readonly ChangeEntry[];
  readonly changes: readonly ChangeEntry[];
  readonly staged: readonly ChangeEntry[];
}

/**
 * The lists of a pane. What is only work inside a submodule is not one of this repository's changes:
 * that repository shows it.
 */
export function groupsOf(files: readonly ChangeEntry[]): Groups {
  const of = (group: ChangeGroup) => files.filter((e) => e.group === group && !onlyInside(e));
  return { conflicts: of('conflict'), changes: of('unstaged'), staged: of('staged') };
}

export const onlyInside = ({ submodule: s }: ChangeEntry): boolean => !!s?.dirty && s.from === s.to;

/** A row's key: a file can be in two groups, and staged as deleted while it is not tracked. */
export const entryKey = (e: ChangeEntry): string => `${e.group} ${e.untracked ? '?' : ''}${e.path}`;

const LETTERS: readonly string[] = ['M', 'T', 'A', 'D', 'R', 'C', '!'] satisfies FileStatus[];

/** Git's letter of an entry; one this build does not know is a change. */
export function letterOf(e: ChangeEntry): FileStatus {
  if (e.untracked) return '?';
  return LETTERS.includes(e.letter) ? (e.letter as FileStatus) : 'M';
}

/** The name and the folder of a path with `/`; an untracked folder keeps its slash. */
export function split(path: string): { name: string; folder: string } {
  const end = path.endsWith('/') ? path.length - 2 : path.length;
  const at = path.lastIndexOf('/', end);
  return at < 0 ? { name: path, folder: '' } : { name: path.slice(at + 1), folder: path.slice(0, at) };
}

/** The diff a row opens. */
export function sourceOf(e: ChangeEntry): DiffSource {
  const { path, from } = e;
  if (e.group === 'conflict') return { kind: 'conflict', path };
  if (e.group === 'staged') return { kind: 'staged', path, from };
  return e.untracked ? { kind: 'untracked', path } : { kind: 'unstaged', path, from };
}

/** Git does not track the file: it is listed, or a folder of it is (untracked folders are one row). */
export function isUntracked(files: readonly ChangeEntry[], path: string): boolean {
  return files.some(
    (e) => e.untracked && (e.path === path || (e.path.endsWith('/') && path.startsWith(e.path))),
  );
}

/**
 * The diff a view of `source` shows as the checkout is now (null: not read yet). A file that was shown
 * as untracked and that git holds now is the work tree against the index; the work tree against HEAD of
 * a file git does not track is that file, all added, and its lines are staged as such.
 */
export function liveSource(source: DiffSource, files: readonly ChangeEntry[] | null): DiffSource {
  if (files === null) return source;
  const { path } = source;
  if (source.kind === 'untracked')
    return isUntracked(files, path) ? source : { kind: 'unstaged', path, from: null };
  const staged = () => files.some((e) => e.group === 'staged' && e.path === path);
  if (source.kind === 'work' && isUntracked(files, path) && !staged()) return { kind: 'untracked', path };
  return source;
}

/** Both are the diff of one file. */
export function sameSource(a: DiffSource, b: DiffSource): boolean {
  if (a.kind !== b.kind || a.path !== b.path) return false;
  if (a.kind === 'commit') return b.kind === 'commit' && a.id === b.id;
  if (a.kind === 'range') return b.kind === 'range' && a.id === b.id && a.oldest === b.oldest;
  if (a.kind === 'stash') return b.kind === 'stash' && a.oid === b.oid;
  return true;
}
