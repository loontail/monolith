// What Find in the Git tab filters a repository's graph by: the text (in the messages, the hashes
// and the authors, as it is typed), the time and the authors; how they become the core's filter;
// the marks of the found words; the bars of the time histogram. Conditions of different kinds hold
// together, several authors any of them. The branches are Solo (`solo.ts`), beside. Days are the
// user's local ones. Pure.

import type { GraphFilter } from './api';

/**
 * A time: any, today, the last days, a range of days (`to` included), one day, or after a tag was
 * made (`at`, ms).
 */
export type When =
  | { readonly kind: 'any' }
  | { readonly kind: 'today' }
  | { readonly kind: 'days'; readonly days: number }
  | { readonly kind: 'range'; readonly from: number | null; readonly to: number | null }
  | { readonly kind: 'tag'; readonly name: string; readonly at: number };

/** An author as a filter names them (`key`: the address in lower case), and what is shown. */
export interface FindAuthor {
  readonly key: string;
  readonly name: string;
}

export interface Conditions {
  /** Looked for in the messages, the hashes and the authors. */
  readonly text: string;
  /** Letter case counts. */
  readonly cased: boolean;
  readonly regex: boolean;
  readonly when: When;
  readonly authors: readonly FindAuthor[];
}

export const NO_CONDITIONS: Conditions = {
  text: '',
  cased: false,
  regex: false,
  when: { kind: 'any' },
  authors: [],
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
    case 'tag':
      // After the second it was made in: not the commit it names.
      return { since: Math.floor(when.at / 1000) * 1000 + 1000, until: null };
  }
}

/** The kinds of condition that are given: the badge of the toolbar's Find counts them. */
export function kindsOf(c: Conditions): number {
  return [c.text.trim() !== '', c.when.kind !== 'any', c.authors.length > 0].filter(Boolean).length;
}

/** Some condition filters the graph. */
export const filters = (c: Conditions) => kindsOf(c) > 0;

/** The core's filter of the conditions. */
export function filterOf(c: Conditions, now: number): GraphFilter {
  const { since, until } = rangeOf(c.when, now);
  return {
    text: c.text.trim(),
    lookIn: { messages: true, hashes: true, authors: true },
    case: c.cased,
    regex: c.regex,
    authors: c.authors.map((a) => a.key),
    since,
    until,
  };
}

/** The places of the text in a subject, to mark: plain, or a pattern's matches; [] when none. */
export function marksOf(subject: string, c: Conditions): readonly (readonly [number, number])[] {
  const text = c.text.trim();
  if (text === '') return [];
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

/** The start of the local day a date field gives (`2026-11-01`); null for anything else. */
export function dayIn(text: string): number | null {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text.trim());
  if (!date) return null;
  const at = new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3])).getTime();
  return Number.isNaN(at) ? null : at;
}

/** Whether `when` is the range of one day, and which. */
export function oneDay(when: When): number | null {
  return when.kind === 'range' && when.from !== null && when.from === when.to ? when.from : null;
}

// ---- The bars of the time histogram ----

/** The histogram of the whole history: `count` bars of `days` days each, the last ending today. */
export interface Bars {
  readonly counts: readonly number[];
  readonly days: number;
}

/** The days a bar of the histogram holds, its first and its last, on `now`'s day. */
export function barDays(bars: Bars, i: number, now: number): { from: number; to: number } {
  const after = bars.counts.length - i;
  return { from: daysAfter(now, 1 - after * bars.days), to: daysAfter(now, (1 - after) * bars.days) };
}

/** Whether a bar holds a day of a time (an open time holds every bar). */
export function barIn(bars: Bars, i: number, when: When, now: number): boolean {
  if (when.kind === 'any') return false;
  const { since, until } = rangeOf(when, now);
  const { from, to } = barDays(bars, i, now);
  return (since === null || daysAfter(to, 1) > since) && (until === null || from < until);
}
