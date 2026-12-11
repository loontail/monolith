// What Find in the Git tab filters a repository's graph by: the text (in the messages, the hashes
// and the authors, as it is typed), the time and the authors; how they become the core's filter;
// the marks of the found words; a date as it is typed; each day's commits, which the calendar of the
// Date chip draws. Conditions of different kinds hold together, several authors any of them. The
// branches are Solo (`solo.ts`), beside. Days are the user's local ones. Pure.

import { dayOf, daysAfter, daysBetween, daysIn, monthOf, monthsAfter } from '@monolith/design-system/days';
import type { GraphFilter } from './api';

export { dayOf, daysAfter };

/** What the last days of a rolling time are counted in. */
export type Span = 'days' | 'weeks' | 'months';

/**
 * A time. A rolling one moves with today: today, yesterday, the last `n` days, weeks or months with
 * today the last of them, this year so far, or after a tag was made (`at`, ms). A range is of fixed
 * days (`to` included); either end may be open.
 */
export type When =
  | { readonly kind: 'any' }
  | { readonly kind: 'today' }
  | { readonly kind: 'yesterday' }
  | { readonly kind: 'last'; readonly n: number; readonly span: Span }
  | { readonly kind: 'year' }
  | { readonly kind: 'tag'; readonly name: string; readonly at: number }
  | { readonly kind: 'range'; readonly from: number | null; readonly to: number | null };

/** The most days, weeks or months a rolling time goes back. */
export const MOST_LAST = 999;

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

/** The first day of the last `n` days, weeks or months, today the last of them. */
function firstOfLast(n: number, span: Span, now: number): number {
  if (span === 'months') return daysAfter(monthsAfter(now, -n), 1);
  return daysAfter(now, 1 - n * (span === 'weeks' ? 7 : 1));
}

/** From when and before when, ms; null: no bound. */
export function rangeOf(when: When, now: number): { since: number | null; until: number | null } {
  switch (when.kind) {
    case 'any':
      return { since: null, until: null };
    case 'today':
      return { since: dayOf(now), until: null };
    case 'yesterday':
      return { since: daysAfter(now, -1), until: dayOf(now) };
    case 'last':
      return { since: firstOfLast(when.n, when.span, now), until: null };
    case 'year':
      return { since: new Date(new Date(now).getFullYear(), 0, 1).getTime(), until: null };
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

/** It moves with today, unlike a range of fixed days. */
export const rolling = (when: When) => when.kind !== 'any' && when.kind !== 'range';

/**
 * The first and the last day a time holds, as a calendar draws it: a rolling one up to today (or
 * yesterday); null: open on that side.
 */
export function daysOf(when: When, now: number): { from: number | null; to: number | null } {
  if (when.kind === 'any') return { from: null, to: null };
  if (when.kind === 'range') return { from: when.from, to: when.to };
  const { since, until } = rangeOf(when, now);
  return { from: since === null ? null : dayOf(since), to: daysAfter(until ?? daysAfter(now, 1), -1) };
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

/** A filter that keeps every commit: the core sends no ids for it, only the counts. */
export const keepsAll = (f: GraphFilter): boolean =>
  (f.text.trim() === '' || !(f.lookIn.messages || f.lookIn.hashes || f.lookIn.authors)) &&
  f.authors.length === 0 &&
  f.since == null &&
  f.until == null;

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

/** Whether `when` is the range of one day, and which. */
export function oneDay(when: When): number | null {
  return when.kind === 'range' && when.from !== null && when.from === when.to ? when.from : null;
}

// ---- A date as it is typed ----

/** The order of a date's numbers where the user is: "11/24/2026" is month, day, year. */
export type DateOrder = 'mdy' | 'dmy' | 'ymd';

/** The order of the numbers of a date in `locale` (the user's without one). */
export function dateOrder(locale?: string): DateOrder {
  const order = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(2026, 10, 24))
    .filter((p) => p.type === 'year' || p.type === 'month' || p.type === 'day')
    .map((p) => p.type[0])
    .join('');
  return order === 'dmy' || order === 'ymd' ? order : 'mdy';
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

let ownMonths: readonly (readonly string[])[] | null = null;

/** The names of the months where the user is, in full and short, without their dots. */
function localMonths(): readonly (readonly string[])[] {
  ownMonths ??= (['long', 'short'] as const).map((month) => {
    const format = new Intl.DateTimeFormat(undefined, { month });
    return MONTHS.map((_, i) =>
      format
        .format(new Date(2026, i, 1))
        .toLowerCase()
        .replace(/\./gu, ''),
    );
  });
  return ownMonths;
}

/** Which month a word names (0: January), in English or the user's language: "nov", "November". */
function monthNamed(word: string): number | null {
  const w = word.replace(/\.$/u, '');
  if (w.length < 3 || /\d/u.test(w)) return null;
  const [long = [], short = []] = localMonths();
  for (let i = 0; i < 12; i++) {
    if ((MONTHS[i] ?? '').startsWith(w) || short[i] === w || (long[i] ?? '').startsWith(w)) return i;
  }
  return null;
}

/** The start of a day of the calendar; null for one it does not have ("Feb 31"). */
function dateOf(year: number, month: number, day: number): number | null {
  if (year < 1970 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
  return day > daysIn(new Date(year, month - 1, 1).getTime())
    ? null
    : new Date(year, month - 1, day).getTime();
}

/** A year as it is typed: four digits, or two (`25`: 2025). */
const yearOf = (text: string) => (text.length === 2 ? 2000 + Number(text) : Number(text));

/** A day of a month (from 1); without a year, the last such day up to today. */
function dayOfYear(month: number, day: number, year: string | undefined, now: number): number | null {
  if (year !== undefined) return dateOf(yearOf(year), month, day);
  const today = dayOf(now);
  const thisYear = new Date(now).getFullYear();
  // Feb 29 may be some years back; Feb 30 is in none.
  for (let y = thisYear; y > thisYear - 8; y--) {
    const at = dateOf(y, month, day);
    if (at !== null && at <= today) return at;
  }
  return null;
}

/** A day of the month as it is typed: "9", "09", "9.". */
const dateNumber = (word: string) => (/^\d{1,2}\.?$/u.test(word) ? Number.parseInt(word, 10) : null);

/**
 * The start of the local day a typed date names; null for anything else. It reads `2026-11-09`,
 * `11/9` and `11/9/2026` in the order of the user's dates (`order`), `nov 9`, `Nov 9, 2026`,
 * `9 November`, `jun 2 2025`, `today` and `yesterday`, in any case; without a year it is the last
 * such day up to today (`now`).
 */
export function dayIn(text: string, now = Date.now(), order: DateOrder = dateOrder()): number | null {
  const typed = text.trim().toLowerCase();
  if (typed === '') return null;
  if (typed === 'today') return dayOf(now);
  if (typed === 'yesterday') return daysAfter(now, -1);
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\.?$/u.exec(typed);
  if (iso) return dateOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numbers = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}|\d{2}))?\.?$/u.exec(typed);
  if (numbers) {
    const [a, b] = [Number(numbers[1]), Number(numbers[2])];
    return order === 'dmy' ? dayOfYear(b, a, numbers[3], now) : dayOfYear(a, b, numbers[3], now);
  }
  const words = typed.split(/[\s,]+/u).filter((w) => w !== '');
  if (words.length < 2 || words.length > 3) return null;
  const [first = '', second = '', year] = words;
  if (year !== undefined && !/^(?:\d{4}|\d{2})$/u.test(year)) return null;
  const named = monthNamed(first);
  const month = named ?? monthNamed(second);
  const date = named !== null ? dateNumber(second) : dateNumber(first);
  return month === null || date === null ? null : dayOfYear(month + 1, date, year, now);
}

// ---- Each day's commits ----

/**
 * Each day's commits under the conditions other than time, as the core counts them: from the
 * oldest commit's day to the last before `end` (the start of the day after the today they were read
 * on), oldest first.
 */
export interface Days {
  readonly counts: readonly number[];
  readonly end: number;
}

export const NO_DAYS: Days = { counts: [], end: 0 };

/** The commits of a day: 0 before the history's first; null where nothing is known. */
export function commitsOn(days: Days, day: number): number | null {
  const n = days.counts.length;
  if (n === 0) return null;
  const at = n - daysBetween(day, days.end);
  if (at >= n) return null;
  return at < 0 ? 0 : (days.counts[at] ?? 0);
}

/** The commits of the month `at` is in; null where nothing is known of any of its days. */
export function commitsInMonth(days: Days, at: number): number | null {
  const first = monthOf(at);
  let sum: number | null = null;
  for (let i = 0; i < daysIn(first); i++) {
    const n = commitsOn(days, daysAfter(first, i));
    if (n !== null) sum = (sum ?? 0) + n;
  }
  return sum;
}

/** The day of the oldest commit; null where nothing is known. */
export function firstDay(days: Days): number | null {
  return days.counts.length === 0 ? null : daysAfter(days.end, -days.counts.length);
}
