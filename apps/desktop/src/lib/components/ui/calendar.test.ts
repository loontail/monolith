import { describe, expect, it } from 'vitest';
import { dayByKey, placeOf, weekdays, weeksOf } from './calendar';

const at = (month: number, day: number, year = 2026) => new Date(year, month - 1, day).getTime();
const dates = (week: (number | null)[]) => week.map((d) => (d === null ? 0 : new Date(d).getDate()));

describe('a month of the calendar', () => {
  it('is its weeks, from the first day of a week', () => {
    // October 2026 starts on a Thursday: four days before it from Sunday, three from Monday.
    const sunday = weeksOf(at(10, 1), 0);
    expect(sunday.length).toBe(5);
    expect(dates(sunday[0] ?? [])).toEqual([0, 0, 0, 0, 1, 2, 3]);
    expect(dates(sunday[4] ?? [])).toEqual([25, 26, 27, 28, 29, 30, 31]);
    expect(dates(weeksOf(at(10, 1), 1)[0] ?? [])).toEqual([0, 0, 0, 1, 2, 3, 4]);
    // Nothing after its last day; Feb 2026 is four whole weeks, Aug 2026 six.
    expect(dates(weeksOf(at(11, 1), 0)[4] ?? [])).toEqual([29, 30]);
    expect(weeksOf(at(2, 1), 0).length).toBe(4);
    expect(weeksOf(at(8, 1), 0).length).toBe(6);
  });

  it('names the days of a week from its first', () => {
    expect(weekdays(0, 'en-US').map((d) => d.short)).toEqual(['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']);
    expect(weekdays(1, 'en-US').map((d) => d.short)).toEqual(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
    expect(weekdays(0, 'en-US')[2]?.long).toBe('Tuesday');
  });

  it('goes a day, a week, a month and a year with the keys', () => {
    const day = at(11, 24);
    expect(dayByKey(day, 'ArrowLeft', false, 0)).toBe(at(11, 23));
    expect(dayByKey(day, 'ArrowRight', false, 0)).toBe(at(11, 25));
    expect(dayByKey(day, 'ArrowUp', false, 0)).toBe(at(11, 17));
    expect(dayByKey(at(11, 28), 'ArrowDown', false, 0)).toBe(at(12, 5));
    expect(dayByKey(day, 'PageUp', false, 0)).toBe(at(10, 24));
    expect(dayByKey(day, 'PageUp', true, 0)).toBe(at(11, 24, 2025));
    expect(dayByKey(at(1, 31, 2027), 'PageDown', false, 0)).toBe(at(2, 28, 2027));
    expect(dayByKey(at(3, 31), 'PageUp', false, 0)).toBe(at(2, 28));
    // Tuesday Nov 24: its week is Sunday 22 to Saturday 28, or Monday 23 to Sunday 29.
    expect([dayByKey(day, 'Home', false, 0), dayByKey(day, 'End', false, 0)]).toEqual([
      at(11, 22),
      at(11, 28),
    ]);
    expect([dayByKey(day, 'Home', false, 1), dayByKey(day, 'End', false, 1)]).toEqual([
      at(11, 23),
      at(11, 29),
    ]);
    expect(dayByKey(day, 'Enter', false, 0)).toBeNull();
  });

  it('places a day in a range: its ends, between them, an open side up to today', () => {
    const last = at(11, 24);
    const place = (d: number, from: number | null, to: number | null) => placeOf(d, from, to, last);
    expect(place(at(10, 26), at(10, 26), at(11, 13))).toBe('from');
    expect(place(at(11, 13), at(10, 26), at(11, 13))).toBe('to');
    expect(place(at(11, 1), at(10, 26), at(11, 13))).toBe('in');
    expect(place(at(11, 14), at(10, 26), at(11, 13))).toBeNull();
    expect(place(at(11, 19), at(11, 19), at(11, 19))).toBe('one');
    expect(place(at(11, 20), at(11, 19), at(11, 19))).toBeNull();
    // Since a day: up to today, not after; until a day: from the start.
    expect(place(at(11, 24), at(11, 9), null)).toBe('in');
    expect(place(at(11, 25), at(11, 9), null)).toBeNull();
    expect(place(at(11, 24), at(11, 24), null)).toBe('one');
    expect(place(at(1, 1, 2024), null, at(11, 13))).toBe('in');
    expect(place(at(11, 1), null, null)).toBeNull();
  });
});
