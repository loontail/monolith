// What Find says of its conditions: a time, a chip's value, the summary, where the selected commit
// is among those kept. Dates are written as the user's dates are (the system's language and order).

import { oneDay, type Conditions, type Span, type When } from '$lib/git/find';
import type { FindState } from '$lib/git/find.svelte';
import type { Focus } from '$lib/git/solo';
import { visibleText } from '$lib/cards/visibleText';
import { i18n } from '$lib/i18n/index.svelte';

const t = i18n.t;
const DAY = { month: 'short', day: 'numeric' } as const;
const DAY_OF_YEAR = { year: 'numeric', month: 'short', day: 'numeric' } as const;
const day = new Intl.DateTimeFormat(undefined, DAY);
const dayOfYear = new Intl.DateTimeFormat(undefined, DAY_OF_YEAR);

const sameYear = (a: number, b: number) => new Date(a).getFullYear() === new Date(b).getFullYear();

/** "Nov 29". */
export const dayWords = (at: number) => day.format(at);

/** "Nov 29" this year, "Nov 29, 2024" before. */
export const dateWords = (at: number, now = Date.now()) => (sameYear(at, now) ? day : dayOfYear).format(at);

/** "Nov 29, 2026": a day in a date field, its year always. */
export const fieldWords = (at: number) => dayOfYear.format(at);

/**
 * Two days as one span, each part once: "Nov 9 – 20", "Oct 26 – Nov 13", "Jun 2 – Jul 18, 2025"
 * (a year that is not this one), "Nov 19" (one day). `locale`: the user's without one.
 */
export function spanWords(from: number, to: number, now = Date.now(), locale?: string): string {
  const year = sameYear(from, now) && sameYear(to, now) ? DAY : DAY_OF_YEAR;
  const format =
    locale === undefined ? (year === DAY ? day : dayOfYear) : new Intl.DateTimeFormat(locale, year);
  if (from === to) return format.format(from);
  // The narrow spaces of a span are the spaces the rest of the app writes.
  return format.formatRange(Math.min(from, to), Math.max(from, to)).replace(/\s/gu, ' ');
}

/** A number as the counts say it: "1,284". */
export const figure = (n: number) => n.toLocaleString('en');

/** "day", "weeks": a span's unit as many of it as `n`. */
export function spanUnit(span: Span, n: number): string {
  if (span === 'days') return t(n === 1 ? 'git.find.span.day' : 'git.find.span.days');
  if (span === 'weeks') return t(n === 1 ? 'git.find.span.week' : 'git.find.span.weeks');
  return t(n === 1 ? 'git.find.span.month' : 'git.find.span.months');
}

/** "Nov 3 – 29", "Nov 29", "Since Nov 3", "Until Nov 29". */
function rangeWords(when: Extract<When, { kind: 'range' }>): string {
  const one = oneDay(when);
  if (one !== null) return dateWords(one);
  if (when.from === null) return when.to === null ? '' : t('git.find.untilDay', { day: dateWords(when.to) });
  if (when.to === null) return t('git.find.sinceDay', { day: dateWords(when.from) });
  return spanWords(when.from, when.to);
}

/** "Any time", "Today", "Last 2 weeks", "This year", "Nov 3 – 29", "Since v0.4.0". */
export function whenWords(when: When): string {
  switch (when.kind) {
    case 'any':
      return t('git.find.anyTime');
    case 'today':
      return t('git.find.today');
    case 'yesterday':
      return t('git.find.yesterday');
    case 'last':
      return t('git.find.lastOf', { n: when.n, span: spanUnit(when.span, when.n) });
    case 'year':
      return t('git.find.thisYear');
    case 'range':
      return rangeWords(when);
    case 'tag':
      return t('git.find.sinceTag', { tag: visibleText(when.name) });
  }
}

/**
 * A time as its chip says it: a rolling one by its name ("2 weeks", "This year", "Since v0.4.0"),
 * fixed days as dates ("Nov 9 – 20", "Jun 2 – Jul 18, 2025", "Nov 19").
 */
export function whenChip(when: When): string {
  if (when.kind === 'last') return t('git.find.spanOf', { n: when.n, span: spanUnit(when.span, when.n) });
  return whenWords(when);
}

/** "Kim", "Kim +2": the first of some names and how many more. */
export function namesWords(names: readonly string[]): string {
  const [first = ''] = names;
  return names.length > 1 ? `${visibleText(first)} +${names.length - 1}` : visibleText(first);
}

const branch = (key: string) => key.replace(/^(?:local|remote) /u, '');

/** The branches' chip: those in Solo, or all but the hidden ones; `all`: every name, not "main +2". */
export function branchWords(focus: Focus, all = false): string {
  const shown = focus.names.map(branch);
  const names = all ? shown.map(visibleText).join(', ') : namesWords(shown);
  return focus.mode === 'solo' ? names : t('git.find.allBut', { names });
}

/** "Kim · Last 7 days": every condition that is given, the branches' focus too. */
export function summaryOf(c: Conditions, focus: Focus | null): string {
  const parts: string[] = [];
  const text = visibleText(c.text.trim());
  if (text !== '') parts.push(t('git.find.quoted', { text }));
  if (c.authors.length > 0) parts.push(c.authors.map((a) => visibleText(a.name)).join(', '));
  if (c.when.kind !== 'any') parts.push(whenWords(c.when));
  if (focus) {
    const names = focus.names.map((n) => visibleText(branch(n))).join(', ');
    parts.push(t(focus.mode === 'solo' ? 'git.find.solo' : 'git.find.hiddenBranches', { names }));
  }
  return parts.join(' · ');
}

/**
 * "Kim · 7 days · task/git-hunks · Only matches": the filters that are set, as their rows in the
 * Filters menu say them; '' while none is.
 */
export function filtersWords(c: Conditions, focus: Focus | null, only: boolean): string {
  const parts: string[] = [];
  if (c.authors.length > 0) parts.push(c.authors.map((a) => visibleText(a.name)).join(', '));
  if (c.when.kind !== 'any') parts.push(whenChip(c.when));
  if (focus) parts.push(branchWords(focus));
  if (only) parts.push(t('git.find.only'));
  return parts.join(' · ');
}

/**
 * "2 of 5": the selected commit's place among those kept; "5 found" while it is none of them; "No
 * matches"; "Reading…"; empty when Find filters nothing.
 */
export function countWords(find: FindState, selected: string | null): string {
  if (!find.active) return '';
  if (find.matched === null) return t('git.find.reading');
  const n = find.count;
  if (n === 0) return t('git.find.none');
  const at = selected === null ? 0 : find.placeOf(selected);
  return at > 0
    ? t('git.find.count', { n: figure(at), total: figure(n) })
    : t('git.find.found', { n: figure(n) });
}
