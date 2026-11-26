// Git's marks in the Files tree (files-editor.md 2.1): a letter per changed file, a dot on the folders
// above it, and the deleted files git still tracks as ghosts of their folder. Built from the changed
// files of the checkouts that meet the tree's folder (git.md 5.1, `ChangeEntry`). Inside a nested
// checkout only that checkout speaks: what the one around it says of its folder (an untracked folder,
// mostly) is not shown. A folder git lists as untracked (`dir/`) marks itself and everything below
// it as added.

/** The tree's letters: added, modified, renamed or copied, deleted, in conflict. */
export type Letter = 'A' | 'M' | 'R' | 'D' | '!';
export type FolderMark = 'changed' | 'added';

/** A changed file as the marks need it: git's letter, and whether it is an untracked file or folder. */
export interface MarkedFile {
  /** Relative to the checkout, with `/`; a folder ends with one. */
  readonly path: string;
  /** `M` `T` `A` `D` `R` `C`, or `!` for a conflict. */
  readonly letter: string;
  readonly untracked: boolean;
  readonly folder: boolean;
}

/** A checkout as the marks need it: its folder and its changed files. */
export interface MarkedRepo {
  readonly path: string;
  /** A file changed on both sides is two entries. */
  readonly files: readonly MarkedFile[];
}

/** Which letter a file changed on both sides shows: the one that says more. */
const RANK: Readonly<Record<Letter, number>> = { M: 0, A: 1, R: 2, D: 3, '!': 4 };

/** The tree's letter of one entry, as the Changes panel shows it (an untracked file reads "A"). */
export function letterOf(file: Pick<MarkedFile, 'letter' | 'untracked'>): Letter | null {
  if (file.untracked) return 'A';
  switch (file.letter) {
    case '!':
      return '!';
    case 'D':
      return 'D';
    case 'R':
    case 'C':
      return 'R';
    case 'A':
      return 'A';
    case 'M':
    case 'T':
      return 'M';
    default:
      return null;
  }
}

/** A path as marks are keyed: `/` between parts, case aside, no trailing slash. */
export function markKey(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase();
}

/** `rel` (with `/`) inside the folder `base`. */
export const markOf = (base: string, rel: string): string => markKey(rel ? `${base}/${rel}` : base);

export interface Marks {
  /** The letter of a file, by its absolute path. */
  letter(path: string): Letter | null;
  /** The dot of a folder with marks below it. */
  folder(path: string): FolderMark | null;
  /** The names of the deleted files git tracks in a folder. */
  ghosts(path: string): string[];
  readonly empty: boolean;
}

export const NO_MARKS: Marks = { letter: () => null, folder: () => null, ghosts: () => [], empty: true };

export function buildMarks(repos: readonly MarkedRepo[]): Marks {
  const tops = repos.map((r) => markKey(r.path)).sort((a, b) => a.length - b.length);
  /** The deepest checkout whose folder holds `key` (or is it). */
  const holder = (key: string): string | null =>
    tops.findLast((top) => key === top || key.startsWith(`${top}/`)) ?? null;
  const letters = new Map<string, Letter>();
  /** The names of the files by their keys, as git spells them. */
  const names = new Map<string, string>();
  /** Each checkout's untracked folders: everything below them is added. */
  const added = new Map<string, string[]>();
  for (const repo of repos) {
    const top = markKey(repo.path);
    const own = added.get(top) ?? [];
    added.set(top, own);
    for (const f of repo.files) {
      const letter = letterOf(f);
      if (!letter) continue;
      const rel = f.path.replaceAll('\\', '/');
      const key = markOf(top, rel);
      // A nested checkout speaks for its own folder.
      if (holder(key) !== top) continue;
      if (f.folder || rel.endsWith('/')) {
        own.push(key);
        continue;
      }
      const was = letters.get(key);
      if (!was || RANK[letter] > RANK[was]) letters.set(key, letter);
      names.set(key, rel.split('/').pop() ?? rel);
    }
  }
  const folders = new Map<string, FolderMark>();
  const ghosts = new Map<string, string[]>();
  // Every folder above a mark gets its dot, a nested checkout's too.
  const up = (key: string, mark: FolderMark) => {
    for (let at = key.lastIndexOf('/'); at > 0; at = key.lastIndexOf('/', at - 1)) {
      const folder = key.slice(0, at);
      if (folders.get(folder) !== 'changed') folders.set(folder, mark);
    }
  };
  for (const [key, letter] of letters) {
    up(key, letter === 'A' ? 'added' : 'changed');
    if (letter !== 'D') continue;
    const folder = key.slice(0, key.lastIndexOf('/'));
    ghosts.set(folder, [...(ghosts.get(folder) ?? []), names.get(key) ?? '']);
  }
  for (const list of added.values())
    for (const key of list) {
      if (folders.get(key) !== 'changed') folders.set(key, 'added');
      up(key, 'added');
    }
  /** `key` lies in an untracked folder of the checkout that holds it. */
  const inAdded = (key: string): boolean => {
    const top = holder(key);
    return top !== null && (added.get(top) ?? []).some((a) => key.startsWith(`${a}/`));
  };
  return {
    empty: letters.size === 0 && folders.size === 0,
    letter: (path) => {
      const key = markKey(path);
      return letters.get(key) ?? (inAdded(key) ? 'A' : null);
    },
    folder: (path) => {
      const key = markKey(path);
      return folders.get(key) ?? (inAdded(key) ? 'added' : null);
    },
    ghosts: (path) => ghosts.get(markKey(path)) ?? [],
  };
}
