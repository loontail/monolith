// What a calendar draws and how its keys move: the weeks of a month, the names of the days of a
// week, the day a key goes to, a range's place on a day. Days are local (`$lib/days`). Pure.

import { daysAfter, daysIn, monthsAfter } from './base/days';

/**
 * The first day of the week, 0 Sunday to 6 Saturday. The app has no rule of its own for it; Sunday
 * is the first, as in the calendars of the user's system.
 */
export const WEEK_STARTS = 0;

/** A known Sunday, for the names of the days. */
const SUNDAY = new Date(2026, 10, 22);

/** Which day of the week `day` is, counted from the week's first (0). */
export const column = (day: number, weekStart: number) => (new Date(day).getDay() - weekStart + 7) % 7;

/** The weeks of the month that starts on `month`: its days in order, null before the first. */
export function weeksOf(month: number, weekStart: number): (number | null)[][] {
  const cells: (number | null)[] = Array.from({ length: column(month, weekStart) }, () => null);
  for (let i = 0; i < daysIn(month); i++) cells.push(daysAfter(month, i));
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The days of a week from `weekStart`: short ("Su") and in full ("Sunday"), as the user's language has them. */
export function weekdays(weekStart: number, locale?: string): { short: string; long: string }[] {
  const short = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const long = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  return Array.from({ length: 7 }, (_, i) => {
    const day = daysAfter(SUNDAY.getTime(), weekStart + i);
    return { short: short.format(day).replace(/\.$/u, '').slice(0, 2), long: long.format(day) };
  });
}

/**
 * The day a key goes to from `day`: the arrows a day and a week, PageUp and PageDown a month, with
 * Shift a year, Home and End the week's first and last day; null for any other key.
 */
export function dayByKey(day: number, key: string, shift: boolean, weekStart: number): number | null {
  switch (key) {
    case 'ArrowLeft':
      return daysAfter(day, -1);
    case 'ArrowRight':
      return daysAfter(day, 1);
    case 'ArrowUp':
      return daysAfter(day, -7);
    case 'ArrowDown':
      return daysAfter(day, 7);
    case 'PageUp':
      return monthsAfter(day, shift ? -12 : -1);
    case 'PageDown':
      return monthsAfter(day, shift ? 12 : 1);
    case 'Home':
      return daysAfter(day, -column(day, weekStart));
    case 'End':
      return daysAfter(day, 6 - column(day, weekStart));
    default:
      return null;
  }
}

/** Where a day stands in a range: an end, the only day, between the ends, or outside. */
export type Place = 'from' | 'to' | 'one' | 'in' | null;

/**
 * Where `day` stands in the range from `from` to `to` (either open: null), up to `last`; an open
 * end runs to the history's start or to `last`.
 */
export function placeOf(day: number, from: number | null, to: number | null, last: number): Place {
  if (from === null && to === null) return null;
  if (day > last) return null;
  if (from !== null && (to ?? last) === from) return day === from ? 'one' : null;
  if (from !== null && day === from) return 'from';
  if (to !== null && day === to) return 'to';
  return (from === null || day > from) && (to === null || day < to) ? 'in' : null;
}
