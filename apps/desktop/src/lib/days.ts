// Local days, as a calendar has them: each is the ms of its start, and the clocks may move in
// between (a day of 23 or 25 hours), so days are counted on the calendar, never in hours. Pure.

export const DAY_MS = 86_400_000;

/** The start of the local day `at` is in. */
export function dayOf(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** The local day `n` days after the one `at` is in. */
export function daysAfter(at: number, n: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

/** Whole days from the day `from` is in to the day `to` is in; less than 0 before it. */
export function daysBetween(from: number, to: number): number {
  return Math.round((dayOf(to) - dayOf(from)) / DAY_MS);
}

/** The first day of the month `at` is in. */
export function monthOf(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/** The days of the month `at` is in. */
export function daysIn(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

/**
 * The same day of the month `n` months after the one `at` is in; the last day of that month where it
 * is shorter (Mar 31, a month back: Feb 28).
 */
export function monthsAfter(at: number, n: number): number {
  const d = new Date(at);
  const month = new Date(d.getFullYear(), d.getMonth() + n, 1);
  return new Date(
    month.getFullYear(),
    month.getMonth(),
    Math.min(d.getDate(), daysIn(month.getTime())),
  ).getTime();
}

/** Whole months from the month `from` is in to the month `to` is in. */
export function monthsBetween(from: number, to: number): number {
  const [a, b] = [new Date(from), new Date(to)];
  return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
}
