// Pure helpers of the Git view (W4-04; docs/design/ide-layout.md §6): the changes of a
// status in groups, the order of a project's repositories, refs by commit, the log filter
// and short dates. No IO.

import type { Commit, GitRef, Repo, RepoStatus, StatusFile } from './compat';

export type ChangeGroup = 'conflict' | 'staged' | 'unstaged';

export interface Change {
  path: string;
  from: string | null;
  /** The letter shown: M, A, D, R, C, T, U (untracked), ! (conflict). */
  letter: string;
  group: ChangeGroup;
  untracked: boolean;
}

const CONFLICTS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/** A status's files as the three groups the view lists (a file can be in two). */
export function groupChanges(files: readonly StatusFile[]): Record<ChangeGroup, Change[]> {
  const out: Record<ChangeGroup, Change[]> = { conflict: [], staged: [], unstaged: [] };
  for (const f of files) {
    const from = f.from ?? null;
    if (f.code === '??') {
      out.unstaged.push({ path: f.path, from, letter: 'U', group: 'unstaged', untracked: true });
      continue;
    }
    if (CONFLICTS.has(f.code)) {
      out.conflict.push({ path: f.path, from, letter: '!', group: 'conflict', untracked: false });
      continue;
    }
    const x = f.code[0] ?? '.';
    const y = f.code[1] ?? '.';
    if (x !== '.') out.staged.push({ path: f.path, from, letter: x, group: 'staged', untracked: false });
    if (y !== '.') out.unstaged.push({ path: f.path, from, letter: y, group: 'unstaged', untracked: false });
  }
  return out;
}

export const changeCount = (status: RepoStatus | null | undefined) => status?.total ?? 0;

export const fileName = (path: string) => path.replace(/\/+$/u, '').split('/').pop() ?? path;
export const dirName = (path: string) => {
  const at = path.replace(/\/+$/u, '').lastIndexOf('/');
  return at > 0 ? path.slice(0, at) : '';
};

const norm = (p: string) => p.replaceAll('/', '\\').replace(/\\+$/u, '').toLowerCase();

/** `path` is `root` or inside it (Windows rules: case and separators ignored). */
export function within(path: string, root: string): boolean {
  const p = norm(path);
  const r = norm(root);
  return p === r || p.startsWith(`${r}\\`);
}

export interface RepoEntry {
  repo: Repo;
  /** Its worktrees, listed under it. */
  worktrees: Repo[];
}

export interface RepoOrder {
  /** The chat's repository (when known), then those with changes. */
  open: RepoEntry[];
  /** Clean repositories, folded under "N clean". */
  clean: RepoEntry[];
  /** The repository that holds the chat's folder. */
  chatRepo: string | null;
}

/**
 * The panel's order (ide-layout.md §6.2): the repository holding the chat's folder first
 * (a worktree when the chat runs in one), then those with changes, then the clean ones.
 * Worktrees sit under their repository unless they hold the chat.
 */
export function orderRepos(repos: readonly Repo[], chatFolder: string | null): RepoOrder {
  // The deepest repository containing the chat's folder.
  let chatRepo: Repo | null = null;
  if (chatFolder)
    for (const r of repos)
      if (within(chatFolder, r.path) && (!chatRepo || r.path.length > chatRepo.path.length)) chatRepo = r;
  const ids = new Set(repos.map((r) => r.id));
  const tops = repos.filter((r) => !r.parent || !ids.has(r.parent) || r.id === chatRepo?.id);
  const entries: RepoEntry[] = tops.map((repo) => ({
    repo,
    worktrees: repos.filter((w) => w.parent === repo.id && w.id !== chatRepo?.id),
  }));
  const dirty = (e: RepoEntry) => changeCount(e.repo.status) > 0 || !!e.repo.error;
  const first = entries.filter((e) => e.repo.id === chatRepo?.id);
  const rest = entries.filter((e) => e.repo.id !== chatRepo?.id);
  return {
    open: [...first, ...rest.filter(dirty)],
    clean: rest.filter((e) => !dirty(e)),
    chatRepo: chatRepo?.id ?? null,
  };
}

const REF_ORDER: Record<string, number> = { branch: 0, remote: 1, tag: 2 };

/** Refs by the commit they name: the checked-out branch first, then local, remote, tags. */
export function refsByCommit(refs: readonly GitRef[]): Map<string, GitRef[]> {
  const map = new Map<string, GitRef[]>();
  for (const r of refs) {
    const list = map.get(r.commit);
    if (list) list.push(r);
    else map.set(r.commit, [r]);
  }
  for (const list of map.values())
    list.sort(
      (a, b) =>
        Number(b.head) - Number(a.head) ||
        (REF_ORDER[a.kind] ?? 3) - (REF_ORDER[b.kind] ?? 3) ||
        a.short.localeCompare(b.short),
    );
  return map;
}

/**
 * The indexes of the commits matching `query` (case-insensitive): in the subject, the
 * author, a ref's name, or the id's start (4+ hex digits).
 */
export function filterCommits(
  commits: readonly Commit[],
  refs: Map<string, GitRef[]>,
  query: string,
): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return commits.map((_, i) => i);
  const hex = /^[0-9a-f]{4,64}$/u.test(q);
  const out: number[] = [];
  for (let i = 0; i < commits.length; i++) {
    const c = commits[i] as Commit;
    if (
      c.subject.toLowerCase().includes(q) ||
      c.author.toLowerCase().includes(q) ||
      (hex && c.id.startsWith(q)) ||
      refs.get(c.id)?.some((r) => r.short.toLowerCase().includes(q))
    )
      out.push(i);
  }
  return out;
}

export type Translate = (key: never, params?: Record<string, string | number>) => string;

/** A short age: "now", "5 min", "3 h", "yesterday", "4 days", then the date. */
export function shortAge(seconds: number, nowMs: number): { key: string; n?: number; date?: string } {
  const age = Math.max(0, Math.floor(nowMs / 1000) - seconds);
  if (age < 60) return { key: 'git.age.now' };
  if (age < 3600) return { key: 'git.age.minutes', n: Math.floor(age / 60) };
  if (age < 86_400) return { key: 'git.age.hours', n: Math.floor(age / 3600) };
  if (age < 2 * 86_400) return { key: 'git.age.yesterday' };
  if (age < 14 * 86_400) return { key: 'git.age.days', n: Math.floor(age / 86_400) };
  const d = new Date(seconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return { key: 'git.age.date', date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` };
}

/** A whole date and time for tooltips and the details pane. */
export function fullDate(seconds: number): string {
  const d = new Date(seconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Initials for an author's mark (no network avatars). */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/u).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

/** A stable hue for an author's mark. */
export function nameHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % 360;
}
