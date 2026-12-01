// DEV ONLY. The filter of the graph over the mocks' commits, as the core answers it: the same
// conditions, counts and bars.

import type { AuthorCount, DayRange, FilterEnd, GraphFilter } from '$lib/git/api';

export interface FindCommit {
  readonly id: string;
  readonly author: { readonly name: string; readonly email: string };
  readonly at: number;
  readonly subject: string;
  readonly body: string;
}

const DAY = 86_400_000;

export const authorKey = (name: string, email: string) =>
  email.trim() === '' ? name.trim().toLowerCase() : email.trim().toLowerCase();

/** A test of strings; null when the pattern is none. */
function matcher(text: string, cased: boolean, regex: boolean): ((hay: string) => boolean) | null {
  if (!regex) {
    const wanted = cased ? text : text.toLowerCase();
    return (hay) => (cased ? hay : hay.toLowerCase()).includes(wanted);
  }
  try {
    const re = new RegExp(text, cased ? 'u' : 'iu');
    return (hay) => re.test(hay);
  } catch {
    return null;
  }
}

/** Nothing to keep out: the core sends no ids then, only the counts. */
export const keepsAll = (f: GraphFilter) =>
  (f.text.trim() === '' || !(f.lookIn.messages || f.lookIn.hashes || f.lookIn.authors)) &&
  f.authors.length === 0 &&
  f.since == null &&
  f.until == null;

export type Filtered = { ids: string[]; end: FilterEnd } | { error: string };

/** What `gitFilter` answers for commits that are newest first. */
export function filterCommits(
  commits: readonly FindCommit[],
  filter: GraphFilter,
  days: DayRange | null,
): Filtered {
  const text = filter.text.trim();
  const look = filter.lookIn;
  const test = text === '' ? null : matcher(text, filter.case, filter.regex);
  if (text !== '' && test === null) return { error: 'not a pattern' };
  if (text.includes('\n')) return { error: 'not a text to look for' };
  const authors = new Set(filter.authors.map((a) => a.toLowerCase()));
  const counts = new Map<string, AuthorCount>();
  /** The commits of each day before the histogram's end, and the oldest day of any. */
  const perDay = new Map<number, number>();
  let oldest = 0;
  const ids: string[] = [];
  for (const c of commits) {
    const words =
      test === null ||
      (look.messages && test(`${c.subject}\n${c.body}`)) ||
      (look.hashes &&
        (filter.regex ? test(c.id) : text.length >= 4 && c.id.startsWith(text.toLowerCase()))) ||
      (look.authors && (test(c.author.name) || test(c.author.email)));
    const when =
      (filter.since == null || c.at >= filter.since) && (filter.until == null || c.at < filter.until);
    const key = authorKey(c.author.name, c.author.email);
    const who = authors.size === 0 || authors.has(key);
    if (words && when) {
      const known = counts.get(key) ?? { ...c.author, key, count: 0 };
      counts.set(key, { ...known, count: known.count + 1 });
    }
    if (days && c.at > 0) {
      const back = Math.floor(Math.max(0, days.end - 1 - c.at) / DAY);
      oldest = Math.max(oldest, back);
      if (words && who) perDay.set(back, (perDay.get(back) ?? 0) + 1);
    }
    if (words && when && who) ids.push(c.id);
  }
  const count = days ? Math.max(1, days.count) : 0;
  const span = Math.floor(oldest / Math.max(1, count)) + 1;
  const bars: number[] = Array.from({ length: count }, () => 0);
  for (const [back, n] of perDay) {
    const bar = count - 1 - Math.floor(back / span);
    if (bar >= 0) bars[bar] = (bars[bar] ?? 0) + n;
  }
  return {
    ids,
    end: {
      matched: ids.length,
      total: commits.length,
      more: false,
      authors: [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      days: bars,
      barDays: days ? span : 1,
    },
  };
}
