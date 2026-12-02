// What the side bar's switcher says under a project's name: the branch of a project that is one
// repository, else the folder the project's folder stands in, with `~` for the user's home folder.
// Pure.

import type { RepoView } from '$lib/git/api';

/**
 * The project's folder is one repository: it is in one, and no other stands in it. A submodule is
 * part of it and a worktree a checkout of it; a folder that holds several, or none at its root, is
 * no one repository.
 */
export function oneRepository(repos: readonly Pick<RepoView, 'kind'>[]): boolean {
  return repos.some((r) => r.kind === 'root') && !repos.some((r) => r.kind === 'nested');
}

/** A path as Windows spells it, a drive or a share: Windows compares its paths without case. */
const WINDOWS = /^(?:[a-z]:|\\\\)/iu;

/** A path without the separators at its end; a root keeps its own (`C:\`, `/`). */
function trimEnd(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '');
  if (trimmed === '') return path.slice(0, 1);
  return /^[a-z]:$/iu.test(trimmed) ? path.slice(0, 3) : trimmed;
}

/** `path` with the home folder at its start written as `~`; as it is when it is not under it. */
export function homeShort(path: string, home: string | null | undefined): string {
  const at = trimEnd(path);
  const base = home ? trimEnd(home) : '';
  if (base === '' || at.length < base.length) return at;
  const fold = (text: string) => (WINDOWS.test(base) ? text.toLowerCase() : text);
  if (fold(at.slice(0, base.length)) !== fold(base)) return at;
  const rest = at.slice(base.length);
  if (rest === '') return '~';
  // Only a whole folder of it: `C:\Users\bo` does not start `C:\Users\bob`.
  return rest[0] === '\\' || rest[0] === '/' ? `~${rest}` : at;
}

/** The folder `path` stands in, with `~` for the home folder; a root stands in none and is itself. */
export function whereItLies(path: string, home: string | null | undefined): string {
  const at = trimEnd(path);
  const cut = Math.max(at.lastIndexOf('\\'), at.lastIndexOf('/'));
  if (cut < 0 || cut === at.length - 1) return homeShort(at, home);
  const parent = at.slice(0, cut);
  // In a root: the drive's (`C:\`) or `/`, with its separator.
  return homeShort(parent === '' || /^[a-z]:$/iu.test(parent) ? at.slice(0, cut + 1) : parent, home);
}
