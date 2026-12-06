// How long ago something was, in as few letters as a column of a list has:
// the graph, the refs, stashes and Blame say it the same way. And when, as a date.

import { i18n, type Locale, type MessageKey } from '$lib/i18n/index.svelte';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;
/** The mean length of a month and of a year. */
export const MONTH = 30.4375 * DAY;
const YEAR = 365.25 * DAY;

/** [up to this long, the length of its unit, its words]: days up to 13, weeks up to 8. */
const STEPS: readonly (readonly [until: number, unit: number, words: MessageKey])[] = [
  [HOUR, MINUTE, 'git.age.minutes'],
  [DAY, HOUR, 'git.age.hours'],
  [14 * DAY, DAY, 'git.age.days'],
  [9 * WEEK, WEEK, 'git.age.weeks'],
  [24 * MONTH, MONTH, 'git.age.months'],
];

/** "now", "12 min", "3 h", "3 d", "5 w", "4 mo", "2 y"; what lies ahead is now. */
export function shortAge(at: number, now: number): string {
  const ms = now - at;
  if (!(ms >= MINUTE)) return i18n.t('git.age.now');
  const step = STEPS.find(([until]) => ms < until);
  const n = Math.floor(ms / (step?.[1] ?? YEAR));
  return i18n.t(step?.[2] ?? 'git.age.years', { n });
}

/** "12 min ago", "now". */
export function longAge(at: number, now: number): string {
  const age = shortAge(at, now);
  return now - at >= MINUTE ? i18n.t('git.age.ago', { age }) : age;
}

/** How the app's language writes a date and a time: its English with the day first and 24 hours. */
const DATES: Readonly<Record<Locale, string>> = { en: 'en-GB' };
const fulls = new Map<string, Intl.DateTimeFormat>();
const mediums = new Map<string, Intl.DateTimeFormat>();

/**
 * The local date, time and zone, as the app's language writes them (not the system's, which may be
 * another language or another clock): "Tuesday, 24 November 2026 at 19:18:01 EET".
 */
export function fullTime(at: number): string {
  const locale = DATES[i18n.locale];
  let full = fulls.get(locale);
  if (!full) {
    full = new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    });
    fulls.set(locale, full);
  }
  return full.format(at);
}

/** The local date and time to the minute, as the app's language writes them: "24 Nov 2026, 19:18". */
export function mediumTime(at: number): string {
  const locale = DATES[i18n.locale];
  let medium = mediums.get(locale);
  if (!medium) {
    medium = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    mediums.set(locale, medium);
  }
  return medium.format(at);
}
