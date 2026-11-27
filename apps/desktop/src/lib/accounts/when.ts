// Moments as the accounts' lines say them: a time today, a weekday within six days, else a date. The
// words around them are English, so the names of days and months are, too. Days are counted by the
// calendar, so a day with a clock change is one day like any other.

const DAY = 24 * 60 * 60 * 1000;

/** How many days of the calendar `ts` is after `now` (before: negative). */
export function daysAfter(ts: number, now: number): number {
  const day = (ms: number) => {
    const d = new Date(ms);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.round((day(ts) - day(now)) / DAY);
}

/** "21:00" */
export const clock = (ts: number): string =>
  new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "Friday", "Fri" */
export const weekday = (ts: number, length: 'long' | 'short'): string =>
  new Date(ts).toLocaleDateString('en-US', { weekday: length });

/** "Dec 24"; in another year than `now`'s "Nov 24, 2027", so that a date a year away never reads as one
 * that has passed. */
export const date = (ts: number, now: number): string =>
  new Date(ts).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(new Date(ts).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  });

/** How a moment is said: by the clock today, by the weekday within six days, else by the date. */
export function nearness(ts: number, now: number): 'today' | 'week' | 'far' {
  const days = Math.abs(daysAfter(ts, now));
  if (days === 0) return 'today';
  return days <= 6 ? 'week' : 'far';
}
