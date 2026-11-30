// What the Find window of the Git tab keeps of a repository: the text and where it is looked for,
// the time, the authors, the paths and the merges; how they become the core's filter; what a chip
// says of them; and the words that can be typed for them (`author:kim since:7d`). Conditions of
// different kinds hold together, several values of one kind any of them. The branches are Solo
// (`solo.ts`), kept beside. Days are the user's local ones. Pure.

import type { GraphFilter } from './api';

/** Where the text is looked for, besides the changes. */
export type Look = 'messages' | 'hashes' | 'authors';
export const LOOKS: readonly Look[] = ['messages', 'hashes', 'authors'];

/** A time: any, today, the last days, a range of days (`to` included), one day. */
export type When =
  | { readonly kind: 'any' }
  | { readonly kind: 'today' }
  | { readonly kind: 'days'; readonly days: number }
  | { readonly kind: 'range'; readonly from: number | null; readonly to: number | null };

export type Merges = 'all' | 'only' | 'without';

/** An author as a filter names them (`key`: the address in lower case), and what is shown. */
export interface FindAuthor {
  readonly key: string;
  readonly name: string;
}

export interface Conditions {
  readonly text: string;
  readonly look: readonly Look[];
  /** The text is looked for in what the commits changed: slow, on Enter. */
  readonly changes: boolean;
  /** Letter case counts. */
  readonly cased: boolean;
  readonly regex: boolean;
  readonly when: When;
  readonly authors: readonly FindAuthor[];
  readonly paths: readonly string[];
  readonly merges: Merges;
}

export const NO_CONDITIONS: Conditions = {
  text: '',
  look: LOOKS,
  changes: false,
  cased: false,
  regex: false,
  when: { kind: 'any' },
  authors: [],
  paths: [],
  merges: 'all',
};

/** How a filter names an author: the address in lower case, or the name without one (as the core). */
export function authorKey(name: string, email: string): string {
  const mail = email.trim();
  return mail === '' ? name.trim().toLowerCase() : mail.toLowerCase();
}

/** The start of the local day `at` is in. */
export function dayOf(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** The local day `n` days after the one `at` is in (the clocks may move in between). */
export function daysAfter(at: number, n: number): number {
  const d = new Date(dayOf(at));
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

/** From when and before when, ms; null: no bound. */
export function rangeOf(when: When, now: number): { since: number | null; until: number | null } {
  switch (when.kind) {
    case 'any':
      return { since: null, until: null };
    case 'today':
      return { since: dayOf(now), until: null };
    case 'days':
      return { since: daysAfter(now, 1 - when.days), until: null };
    case 'range':
      return {
        since: when.from === null ? null : dayOf(when.from),
        until: when.to === null ? null : daysAfter(when.to, 1),
      };
  }
}

/** The text filters the graph now: the changes are looked into on Enter only. */
const textCounts = (c: Conditions) => c.text.trim() !== '' && !c.changes && c.look.length > 0;

/** The kinds of condition that are given: the badge of the toolbar's Find counts them. */
export function kindsOf(c: Conditions): number {
  return [
    textCounts(c),
    c.when.kind !== 'any',
    c.authors.length > 0,
    c.paths.length > 0,
    c.merges !== 'all',
  ].filter(Boolean).length;
}

/** Some condition filters the graph (the text in the changes once it was looked for aside). */
export const filters = (c: Conditions) => kindsOf(c) > 0;

/** The core's filter of the conditions; in the changes its text is not one. */
export function filterOf(c: Conditions, now: number): GraphFilter {
  const { since, until } = rangeOf(c.when, now);
  return {
    text: textCounts(c) ? c.text.trim() : '',
    lookIn: {
      messages: c.look.includes('messages'),
      hashes: c.look.includes('hashes'),
      authors: c.look.includes('authors'),
    },
    case: c.cased,
    regex: c.regex,
    authors: c.authors.map((a) => a.key),
    since,
    until,
    paths: [...c.paths],
    merges: c.merges,
  };
}

/** The places of the text in a subject, to mark: plain, or a pattern's matches; [] when none. */
export function marksOf(subject: string, c: Conditions): readonly (readonly [number, number])[] {
  const text = c.text.trim();
  if (text === '' || c.changes || !c.look.includes('messages')) return [];
  let re: RegExp;
  try {
    re = c.regex
      ? new RegExp(text, c.cased ? 'gu' : 'giu')
      : new RegExp(text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), c.cased ? 'gu' : 'giu');
  } catch {
    return [];
  }
  const out: (readonly [number, number])[] = [];
  for (const m of subject.matchAll(re)) {
    if (m[0] === '') break;
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

/** A subject cut into pieces, each marked or not. */
export function piecesOf(subject: string, marks: readonly (readonly [number, number])[]) {
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [from, to] of marks) {
    if (from > at) out.push({ text: subject.slice(at, from), hit: false });
    out.push({ text: subject.slice(from, to), hit: true });
    at = to;
  }
  if (at < subject.length) out.push({ text: subject.slice(at), hit: false });
  return out;
}

// ---- Words that can be typed ----

/** What typed words set; the rest of the text stays the text. */
export interface Taken {
  readonly text: string;
  readonly set: Partial<Conditions>;
  /** `branch:` names, for Solo. */
  readonly branches: readonly string[];
}

/** `7d`, `7 days`, `2w`, `today`, `yesterday`, a date `2026-11-01`: the start of that day; null. */
export function dayIn(word: string, now: number): number | null {
  const w = word.trim().toLowerCase();
  if (w === 'today') return dayOf(now);
  if (w === 'yesterday') return daysAfter(now, -1);
  const span = /^(\d{1,4})\s*(d|days?|w|weeks?|m|months?)$/u.exec(w);
  if (span) {
    const n = Number(span[1]);
    const unit = span[2]?.[0] === 'w' ? 7 : span[2]?.[0] === 'm' ? 30 : 1;
    return daysAfter(now, 1 - n * unit);
  }
  const date = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(w);
  if (date) {
    const at = new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3])).getTime();
    return Number.isNaN(at) ? null : at;
  }
  return null;
}

/**
 * Takes the words `author:`, `since:`, `until:`, `path:`, `branch:`, `merges:` and `in:changes`
 * out of a text: each that is followed by a space, or every one with `all` (Enter). An author is
 * named as it was typed until the counts name them (`authors`).
 */
export function takeWords(
  text: string,
  c: Conditions,
  now: number,
  all: boolean,
  authors: readonly { key: string; name: string; email: string }[] = [],
): Taken | null {
  const set: { -readonly [K in keyof Conditions]?: Conditions[K] } = {};
  const branches: string[] = [];
  let since: number | null = c.when.kind === 'range' ? c.when.from : null;
  let until: number | null = c.when.kind === 'range' ? c.when.to : null;
  let took = false;
  const rest = text.replace(
    /(^|\s)(author|since|until|path|branch|merges|in):("[^"]*"|\S+)(?=\s|$)/giu,
    (whole, lead: string, name: string, raw: string, at: number) => {
      const end = at + whole.length;
      if (!all && end >= text.length) return whole;
      const value = raw.replace(/^"|"$/gu, '').trim();
      const kind = name.toLowerCase();
      if (value === '') return whole;
      if (kind === 'author') {
        const v = value.toLowerCase();
        const known =
          authors.find((a) => a.key === v || a.email.toLowerCase() === v) ??
          authors.find((a) => a.name.toLowerCase() === v) ??
          authors.find((a) => a.name.toLowerCase().includes(v) || a.email.toLowerCase().includes(v));
        const author = known ? { key: known.key, name: known.name } : { key: v, name: value };
        const list = set.authors ?? c.authors;
        set.authors = list.some((a) => a.key === author.key) ? list : [...list, author];
      } else if (kind === 'since' || kind === 'until') {
        const day = dayIn(value, now);
        if (day === null) return whole;
        if (kind === 'since') since = day;
        else until = day;
        set.when = { kind: 'range', from: since, to: until };
      } else if (kind === 'path') {
        const list = set.paths ?? c.paths;
        set.paths = list.includes(value) ? list : [...list, value];
      } else if (kind === 'branch') branches.push(value);
      else if (kind === 'merges') {
        const v = value.toLowerCase();
        if (v === 'only' || v === 'without' || v === 'all') set.merges = v;
        else if (v === 'no' || v === 'none') set.merges = 'without';
        else return whole;
      } else if (kind === 'in') {
        if (value.toLowerCase() !== 'changes') return whole;
        set.changes = true;
      }
      took = true;
      return lead;
    },
  );
  if (!took) return null;
  return { text: rest.replace(/\s{2,}/gu, ' ').trimStart(), set, branches };
}

// ---- Kept ----

/** The conditions as they are kept, or null for what is not one. */
export function readConditions(value: unknown): Conditions | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const strings = (x: unknown) =>
    Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [];
  const look = strings(v.look).filter((l): l is Look => (LOOKS as readonly string[]).includes(l));
  const authors = Array.isArray(v.authors)
    ? v.authors.flatMap((a: unknown) => {
        const o = a as Record<string, unknown> | null;
        return typeof o?.key === 'string' && typeof o.name === 'string' ? [{ key: o.key, name: o.name }] : [];
      })
    : [];
  const merges = v.merges === 'only' || v.merges === 'without' ? v.merges : 'all';
  return {
    text: typeof v.text === 'string' ? v.text.slice(0, 400) : '',
    look: look.length > 0 || Array.isArray(v.look) ? look : LOOKS,
    changes: v.changes === true,
    cased: v.cased === true,
    regex: v.regex === true,
    when: readWhen(v.when),
    authors,
    paths: strings(v.paths),
    merges,
  };
}

function readWhen(value: unknown): When {
  const w = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const at = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  if (w.kind === 'today') return { kind: 'today' };
  if (w.kind === 'days' && typeof w.days === 'number' && w.days > 0) return { kind: 'days', days: w.days };
  if (w.kind === 'range') return { kind: 'range', from: at(w.from), to: at(w.to) };
  return { kind: 'any' };
}

/** Whether `when` is the range of one day, and which. */
export function oneDay(when: When): number | null {
  return when.kind === 'range' && when.from !== null && when.from === when.to ? when.from : null;
}
