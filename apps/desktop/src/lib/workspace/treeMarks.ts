// Git's marks in the Files tree (files-editor.md 2.1): a letter per changed file, a dot on the folders
// above it, and the deleted files git still tracks as ghosts of their folder. Built from the status
// of the project's repositories, the deepest repository last so its own status wins inside it. A
// folder git lists as untracked (`dir/`) marks itself and everything below it as added.

/** The tree's letters: added, modified, renamed or copied, deleted, in conflict. */
export type Letter = 'A' | 'M' | 'R' | 'D' | '!';
export type FolderMark = 'changed' | 'added';

/** A repository as the marks need it: its folder and its changed files with git's two letters. */
export interface MarkedRepo {
  path: string;
  files: readonly { path: string; code: string }[];
}

const CONFLICT = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/** The tree's letter of git's two letters (index, work tree; `??` untracked, `.` unchanged). */
export function letterOf(code: string): Letter | null {
  if (CONFLICT.has(code)) return '!';
  if (code === '??') return 'A';
  const [x = '.', y = '.'] = code;
  const has = (c: string) => x === c || y === c;
  if (has('D')) return 'D';
  if (has('R') || has('C')) return 'R';
  if (has('A')) return 'A';
  if (has('M') || has('T')) return 'M';
  return null;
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
  const letters = new Map<string, Letter>();
  const folders = new Map<string, FolderMark>();
  const ghosts = new Map<string, string[]>();
  /** Untracked folders: everything below them is added. */
  const added: string[] = [];
  // Every folder above a mark gets its dot, a nested repository's too.
  const up = (path: string, letter: Letter) => {
    const mark: FolderMark = letter === 'A' ? 'added' : 'changed';
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
      const folder = path.slice(0, at);
      if (folders.get(folder) !== 'changed') folders.set(folder, mark);
    }
  };
  const sorted = [...repos].sort((a, b) => markKey(a.path).length - markKey(b.path).length);
  for (const repo of sorted) {
    const top = markKey(repo.path);
    for (const f of repo.files) {
      const letter = letterOf(f.code);
      if (!letter) continue;
      const key = markOf(top, f.path.replaceAll('\\', '/'));
      if (f.path.endsWith('/')) {
        added.push(key);
        if (folders.get(key) !== 'changed') folders.set(key, 'added');
      } else letters.set(key, letter);
      up(key, letter);
      if (letter === 'D' && !f.path.endsWith('/')) {
        const at = key.lastIndexOf('/');
        const folder = key.slice(0, at);
        const name = f.path.replaceAll('\\', '/').split('/').pop() ?? '';
        ghosts.set(folder, [...(ghosts.get(folder) ?? []), name]);
      }
    }
  }
  const empty = letters.size === 0 && folders.size === 0;
  return {
    empty,
    letter: (path) => {
      const key = markKey(path);
      const own = letters.get(key);
      if (own) return own;
      return added.some((a) => key.startsWith(`${a}/`)) ? 'A' : null;
    },
    folder: (path) => {
      const key = markKey(path);
      return folders.get(key) ?? (added.some((a) => key.startsWith(`${a}/`)) ? 'added' : null);
    },
    ghosts: (path) => ghosts.get(markKey(path)) ?? [],
  };
}
