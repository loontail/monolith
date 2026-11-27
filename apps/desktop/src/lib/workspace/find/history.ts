// The searches of a project (files-editor.md 2.2): the last 20, newest first, without duplicates, in
// `localStorage` `monolith.find.recent.<projectId>`. What cannot be read there is no history, quietly.

export interface RecentSearch {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  include: string;
  exclude: string;
  includeIgnored: boolean;
  openOnly: boolean;
}

/** Searches kept per project. */
export const RECENT_MAX = 20;
const KEY = 'monolith.find.recent.';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function store(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const same = (a: RecentSearch, b: RecentSearch): boolean =>
  a.query === b.query &&
  a.caseSensitive === b.caseSensitive &&
  a.wholeWord === b.wholeWord &&
  a.regex === b.regex &&
  a.include === b.include &&
  a.exclude === b.exclude &&
  a.includeIgnored === b.includeIgnored &&
  a.openOnly === b.openOnly;

/** One stored entry as it may be used; null for anything else. */
function readable(raw: unknown): RecentSearch | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  const flag = (v: unknown) => v === true;
  const query = text(r.query);
  if (!query) return null;
  return {
    query,
    caseSensitive: flag(r.caseSensitive),
    wholeWord: flag(r.wholeWord),
    regex: flag(r.regex),
    include: text(r.include) ?? '',
    exclude: text(r.exclude) ?? '',
    includeIgnored: flag(r.includeIgnored),
    openOnly: flag(r.openOnly),
  };
}

/** The project's searches, newest first. */
export function recent(projectId: string, s: Store | null = store()): RecentSearch[] {
  try {
    const raw: unknown = JSON.parse(s?.getItem(KEY + projectId) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const out: RecentSearch[] = [];
    for (const item of raw) {
      const entry = readable(item);
      if (entry && !out.some((e) => same(e, entry))) out.push(entry);
    }
    return out.slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

function write(projectId: string, list: readonly RecentSearch[], s: Store | null): void {
  try {
    if (list.length === 0) s?.removeItem(KEY + projectId);
    else s?.setItem(KEY + projectId, JSON.stringify(list));
  } catch {
    // Full or blocked: the history is only a convenience.
  }
}

/** Puts a search first (once). */
export function remember(projectId: string, entry: RecentSearch, s: Store | null = store()): RecentSearch[] {
  if (!entry.query) return recent(projectId, s);
  const list = [entry, ...recent(projectId, s).filter((e) => !same(e, entry))].slice(0, RECENT_MAX);
  write(projectId, list, s);
  return list;
}

/** Removes one search. */
export function forget(projectId: string, entry: RecentSearch, s: Store | null = store()): RecentSearch[] {
  const list = recent(projectId, s).filter((e) => !same(e, entry));
  write(projectId, list, s);
  return list;
}

/** Removes them all. */
export function clear(projectId: string, s: Store | null = store()): void {
  write(projectId, [], s);
}
