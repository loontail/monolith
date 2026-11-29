// Git's marks in the tree of files: a letter per
// changed file, a dot per folder that has changes below it, and the deleted files git still tracks as
// rows of their folders. A path belongs to the deepest repository that holds it. Pure: the projects'
// store feeds it the changes of their repositories.

import type { ChangeEntry } from './api';

/** A file's letter in the tree. */
export type TreeLetter = 'A' | 'M' | 'R' | 'D' | '!';

/** A folder with changes below it: anything but added files, or only added ones. */
export type FolderMark = 'changed' | 'added';

/** The changes of one repository, where it is. */
export interface RepoFiles {
  /** Its folder, absolute. */
  readonly top: string;
  readonly files: readonly ChangeEntry[];
}

export interface Marks {
  /** By path key (`pathKey`). */
  readonly letters: ReadonlyMap<string, TreeLetter>;
  readonly folders: ReadonlyMap<string, FolderMark>;
  /** Folders git lists as one untracked entry: everything below them is added. */
  readonly untracked: readonly string[];
  /** The names of deleted files by the key of their folder. */
  readonly ghosts: ReadonlyMap<string, readonly string[]>;
}

/** A path as marks are looked up: `/` between its parts, no `/` at its end, in lower case. */
export const pathKey = (path: string): string =>
  path.replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase();

const RANK: Readonly<Record<TreeLetter, number>> = { '!': 4, D: 3, R: 2, M: 1, A: 0 };

/** The letter of one entry: what git says of either side. */
export function treeLetter(e: ChangeEntry): TreeLetter {
  if (e.group === 'conflict') return '!';
  if (e.untracked) return 'A';
  switch (e.letter) {
    case 'D':
      return 'D';
    case 'R':
    case 'C':
      return 'R';
    case 'A':
      return 'A';
    default:
      return 'M';
  }
}

/** Both sides of a file as one letter: a staged new file changed again is still new ("AM"). */
function joined(a: TreeLetter, b: TreeLetter): TreeLetter {
  if (a === 'A' && b === 'M') return 'A';
  if (a === 'M' && b === 'A') return 'A';
  return RANK[a] >= RANK[b] ? a : b;
}

const within = (key: string, top: string): boolean => key === top || key.startsWith(`${top}/`);

const parentOf = (key: string): string => key.slice(0, Math.max(0, key.lastIndexOf('/')));

export function marksOf(repos: readonly RepoFiles[]): Marks {
  const tops = repos.map((r) => pathKey(r.top));
  const letters = new Map<string, TreeLetter>();
  const untracked: string[] = [];
  const deleted = new Map<string, Set<string>>();
  const back = new Set<string>();
  repos.forEach((repo, i) => {
    const top = tops[i] ?? '';
    // What lies in a repository below this one is that one's to say.
    const deeper = tops.filter((t) => t !== top && within(t, top));
    for (const e of repo.files) {
      const key = pathKey(`${top}/${e.path}`);
      if (deeper.some((t) => within(key, t))) continue;
      if (e.folder) {
        untracked.push(key);
        continue;
      }
      const letter = treeLetter(e);
      const known = letters.get(key);
      letters.set(key, known ? joined(known, letter) : letter);
      if (e.untracked) back.add(key);
      else if (e.letter === 'D') {
        const folder = parentOf(key);
        const name = e.path.slice(e.path.lastIndexOf('/') + 1);
        let names = deleted.get(folder);
        if (!names) deleted.set(folder, (names = new Set()));
        names.add(name);
      }
    }
  });
  const folders = new Map<string, FolderMark>();
  // A folder's folders have at least its mark: going up ends where one has it already.
  const mark = (key: string, how: FolderMark) => {
    for (let folder = parentOf(key); folder !== ''; folder = parentOf(folder)) {
      const known = folders.get(folder);
      if (known === 'changed' || known === how) break;
      folders.set(folder, how);
    }
  };
  for (const [key, letter] of letters) mark(key, letter === 'A' ? 'added' : 'changed');
  for (const key of untracked) {
    if (!folders.has(key)) folders.set(key, 'added');
    mark(key, 'added');
  }
  const ghosts = new Map<string, readonly string[]>();
  for (const [folder, names] of deleted) {
    // A file that was deleted and is there again is a new file, not a ghost.
    const gone = [...names].filter((name) => !back.has(`${folder}/${name.toLowerCase()}`));
    if (gone.length > 0) ghosts.set(folder, gone.sort());
  }
  return { letters, folders, untracked, ghosts };
}

/**
 * What the status says of whether HEAD holds the file at `path` (relative to its checkout), until
 * the core answered (`RepoState.inHead`): not where it is untracked, in a folder git lists as
 * untracked, or added and not committed yet. An ignored file is not in the status: it seems held.
 */
export function seemsInHead(files: readonly ChangeEntry[], path: string): boolean {
  const key = pathKey(path);
  return !files.some(
    (e) => (e.untracked || (e.letter === 'A' && e.group === 'staged')) && within(key, pathKey(e.path)),
  );
}

/** The letter of a file; one inside a folder git lists as untracked is added. */
export function letterAt(marks: Marks, path: string): TreeLetter | null {
  const key = pathKey(path);
  return marks.letters.get(key) ?? (marks.untracked.some((u) => within(key, u)) ? 'A' : null);
}

/** The mark of a folder. */
export function folderAt(marks: Marks, path: string): FolderMark | null {
  const key = pathKey(path);
  return marks.folders.get(key) ?? (marks.untracked.some((u) => within(key, u)) ? 'added' : null);
}

/** The deleted files of a folder that git still tracks: rows the tree adds. */
export function ghostsAt(marks: Marks, folder: string): readonly string[] {
  return marks.ghosts.get(pathKey(folder)) ?? [];
}
