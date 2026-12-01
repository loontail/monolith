import { describe, expect, it } from 'vitest';
import {
  commitsInMonth,
  commitsOn,
  dateOrder,
  dayIn,
  dayOf,
  daysAfter,
  daysOf,
  filterOf,
  filters,
  firstDay,
  kindsOf,
  marksOf,
  NO_CONDITIONS,
  NO_DAYS,
  oneDay,
  piecesOf,
  rangeOf,
  rolling,
  type Conditions,
  type When,
} from './find';

/** Nov 30 2026, 15:00 local. */
const NOW = new Date(2026, 10, 30, 15, 0).getTime();
const at = (month: number, day: number, year = 2026) => new Date(year, month - 1, day).getTime();
const c = (more: Partial<Conditions> = {}): Conditions => ({ ...NO_CONDITIONS, ...more });

describe('the conditions of Find', () => {
  it('count the kinds that filter', () => {
    expect(kindsOf(c())).toBe(0);
    expect(filters(c())).toBe(false);
    expect(kindsOf(c({ text: 'resize' }))).toBe(1);
    expect(kindsOf(c({ text: '  ' }))).toBe(0);
    // Words that once meant conditions are text like any other.
    expect(kindsOf(c({ text: 'author:kim in:changes' }))).toBe(1);
    const many = c({ text: 'x', when: { kind: 'today' }, authors: [{ key: 'kim@x', name: 'Kim' }] });
    expect(kindsOf(many)).toBe(3);
  });

  it('are local days', () => {
    expect(dayOf(NOW)).toBe(at(11, 30));
    expect(daysAfter(NOW, -6)).toBe(at(11, 24));
    expect(rangeOf({ kind: 'any' }, NOW)).toEqual({ since: null, until: null });
    expect(rangeOf({ kind: 'today' }, NOW)).toEqual({ since: at(11, 30), until: null });
    expect(rangeOf({ kind: 'last', n: 7, span: 'days' }, NOW)).toEqual({ since: at(11, 24), until: null });
    const day = { kind: 'range', from: at(11, 29), to: at(11, 29) } as const;
    expect(rangeOf(day, NOW)).toEqual({ since: at(11, 29), until: at(11, 30) });
    expect(oneDay(day)).toBe(at(11, 29));
    expect(oneDay({ kind: 'range', from: at(11, 1), to: null })).toBeNull();
    // After a tag: from the second after it was made.
    const tag = new Date(2026, 10, 20, 9, 30, 15, 400).getTime();
    expect(rangeOf({ kind: 'tag', name: 'v0.4.0', at: tag }, NOW)).toEqual({
      since: new Date(2026, 10, 20, 9, 30, 16).getTime(),
      until: null,
    });
  });

  it('roll with today over the ends of months and years', () => {
    const since = (when: When, now: number) => rangeOf(when, now).since;
    // Two weeks: today and the 13 days before it, into the year before.
    expect(since({ kind: 'last', n: 2, span: 'weeks' }, at(1, 5, 2027))).toBe(at(12, 23));
    expect(since({ kind: 'last', n: 2, span: 'weeks' }, at(11, 24))).toBe(at(11, 11));
    expect(since({ kind: 'last', n: 1, span: 'days' }, NOW)).toBe(at(11, 30));
    // A month back from the 31st: from the day after its last day there.
    expect(since({ kind: 'last', n: 1, span: 'months' }, at(3, 31))).toBe(at(3, 1));
    expect(since({ kind: 'last', n: 1, span: 'months' }, at(3, 31, 2028))).toBe(at(3, 1, 2028));
    expect(since({ kind: 'last', n: 2, span: 'months' }, at(1, 15, 2027))).toBe(at(11, 16));
    expect(since({ kind: 'last', n: 18, span: 'months' }, at(11, 24))).toBe(at(5, 25, 2025));
    // Yesterday over a month's and a year's end; this year from its first day.
    expect(rangeOf({ kind: 'yesterday' }, at(3, 1))).toEqual({ since: at(2, 28), until: at(3, 1) });
    expect(rangeOf({ kind: 'yesterday' }, at(1, 1, 2027))).toEqual({
      since: at(12, 31),
      until: at(1, 1, 2027),
    });
    expect(since({ kind: 'year' }, NOW)).toBe(at(1, 1));
    expect(since({ kind: 'year' }, at(1, 1, 2027))).toBe(at(1, 1, 2027));
    // Tomorrow they are other days; a range is not.
    const twoWeeks: When = { kind: 'last', n: 2, span: 'weeks' };
    expect(since(twoWeeks, daysAfter(NOW, 1))).toBe(daysAfter(since(twoWeeks, NOW) ?? 0, 1));
    expect([rolling(twoWeeks), rolling({ kind: 'range', from: at(11, 1), to: at(11, 2) })]).toEqual([
      true,
      false,
    ]);
    expect(rolling({ kind: 'any' })).toBe(false);
  });

  it('hold days a calendar draws: fixed ones, or a rolling time’s up to today', () => {
    expect(daysOf({ kind: 'any' }, NOW)).toEqual({ from: null, to: null });
    expect(daysOf({ kind: 'range', from: at(10, 26), to: at(11, 13) }, NOW)).toEqual({
      from: at(10, 26),
      to: at(11, 13),
    });
    expect(daysOf({ kind: 'range', from: null, to: at(11, 13) }, NOW)).toEqual({
      from: null,
      to: at(11, 13),
    });
    expect(daysOf({ kind: 'last', n: 2, span: 'weeks' }, NOW)).toEqual({ from: at(11, 17), to: at(11, 30) });
    expect(daysOf({ kind: 'yesterday' }, NOW)).toEqual({ from: at(11, 29), to: at(11, 29) });
    expect(daysOf({ kind: 'today' }, NOW)).toEqual({ from: at(11, 30), to: at(11, 30) });
    const tag = new Date(2026, 10, 18, 9, 30).getTime();
    expect(daysOf({ kind: 'tag', name: 'v0.4.0', at: tag }, NOW)).toEqual({
      from: at(11, 18),
      to: at(11, 30),
    });
    // A fixed range is the filter's days, its last one whole.
    const range = rangeOf({ kind: 'range', from: at(6, 2, 2025), to: at(7, 18, 2025) }, NOW);
    expect(range).toEqual({ since: at(6, 2, 2025), until: at(7, 19, 2025) });
  });

  it("become the core's filter", () => {
    const filter = filterOf(c({ text: ' resize ', authors: [{ key: 'kim@x', name: 'Kim' }] }), NOW);
    expect(filter).toEqual({
      text: 'resize',
      lookIn: { messages: true, hashes: true, authors: true },
      case: false,
      regex: false,
      authors: ['kim@x'],
      since: null,
      until: null,
    });
    expect(filterOf(c({ text: 'since:7d clamp(' }), NOW).text).toBe('since:7d clamp(');
  });

  it('mark the found words of a subject, plain or as a pattern', () => {
    const subject = 'Clamp terminal resize to the runtime Resize limits';
    expect(marksOf(subject, c({ text: 'resize' }))).toEqual([
      [15, 21],
      [37, 43],
    ]);
    expect(marksOf(subject, c({ text: 'resize', cased: true }))).toEqual([[15, 21]]);
    expect(marksOf(subject, c({ text: 'res?ize', regex: true, cased: true }))).toEqual([[15, 21]]);
    expect(marksOf(subject, c({ text: '(' }))).toEqual([]);
    expect(marksOf(subject, c({ text: '(', regex: true }))).toEqual([]);
    expect(piecesOf('a resize b', [[2, 8]])).toEqual([
      { text: 'a ', hit: false },
      { text: 'resize', hit: true },
      { text: ' b', hit: false },
    ]);
  });
});

describe('a typed date', () => {
  const read = (text: string, order: 'mdy' | 'dmy' | 'ymd' = 'mdy') => dayIn(text, NOW, order);

  it('is read in its numbers', () => {
    expect(read('2026-11-01')).toBe(at(11, 1));
    expect(read(' 2026-11-29 ')).toBe(at(11, 29));
    expect(read('2026/11/9')).toBe(at(11, 9));
    expect(read('2025.06.02')).toBe(at(6, 2, 2025));
    // Month and day in the order of the user's dates.
    expect(read('11/9')).toBe(at(11, 9));
    expect(read('11/9', 'dmy')).toBe(at(9, 11));
    expect(read('9.11.2025', 'dmy')).toBe(at(11, 9, 2025));
    expect(read('11/9/25')).toBe(at(11, 9, 2025));
    expect(read('7/18/2025')).toBe(at(7, 18, 2025));
    expect(read('11/9', 'ymd')).toBe(at(11, 9));
  });

  it('is read in words, either way round, any case', () => {
    expect(read('nov 9')).toBe(at(11, 9));
    expect(read('Nov 9, 2026')).toBe(at(11, 9));
    expect(read('NOVEMBER 9 2026')).toBe(at(11, 9));
    expect(read('9 nov')).toBe(at(11, 9));
    expect(read('9 November 2025')).toBe(at(11, 9, 2025));
    expect(read('jun 2 2025')).toBe(at(6, 2, 2025));
    expect(read('sept 30')).toBe(at(9, 30));
    expect(read('Jun. 2')).toBe(at(6, 2));
    expect(read('today')).toBe(at(11, 30));
    expect(read('Yesterday')).toBe(at(11, 29));
  });

  it('without a year is the last such day up to today', () => {
    expect(read('nov 30')).toBe(at(11, 30));
    expect(read('dec 1')).toBe(at(12, 1, 2025));
    expect(read('12/25')).toBe(at(12, 25, 2025));
    // Feb 29 of the leap year before.
    expect(read('feb 29')).toBe(at(2, 29, 2024));
  });

  it('is nothing where it names no day', () => {
    for (const text of [
      '',
      '7d',
      'nov',
      'feb 31',
      'feb 30 2024',
      '13/40',
      '2026-02-30',
      '2026-13-01',
      'nov 9 2026 x',
      'jux 9',
      'nov 9 202',
    ]) {
      expect([text, read(text)]).toEqual([text, null]);
    }
    expect(read('feb 29 2025')).toBeNull();
    expect(read('feb 29 2024')).toBe(at(2, 29, 2024));
  });

  it('follows the order of the dates where the user is', () => {
    expect(dateOrder('en-US')).toBe('mdy');
    expect(dateOrder('en-GB')).toBe('dmy');
    expect(dateOrder('de-DE')).toBe('dmy');
    expect(dateOrder('ja-JP')).toBe('ymd');
  });
});

describe("each day's commits", () => {
  /** Nov 26 to Nov 30, the day after it the end. */
  const days = { counts: [3, 0, 1, 0, 2], end: at(12, 1) };

  it('are known from the oldest commit’s day to today', () => {
    expect(commitsOn(days, at(11, 30))).toBe(2);
    expect(commitsOn(days, new Date(2026, 10, 26, 18).getTime())).toBe(3);
    expect(commitsOn(days, at(11, 27))).toBe(0);
    // Before the history: none; after today, or nothing read: not known.
    expect(commitsOn(days, at(11, 1))).toBe(0);
    expect(commitsOn(days, at(12, 1))).toBeNull();
    expect(commitsOn(NO_DAYS, at(11, 30))).toBeNull();
    expect(firstDay(days)).toBe(at(11, 26));
    expect(firstDay(NO_DAYS)).toBeNull();
  });

  it('add up to a month’s', () => {
    expect(commitsInMonth(days, at(11, 15))).toBe(6);
    expect(commitsInMonth(days, at(10, 1))).toBe(0);
    expect(commitsInMonth(days, at(12, 1))).toBeNull();
  });

  it('keep their days over a change of the clocks', () => {
    // Mar 29 2026 is 23 hours long in much of Europe, Nov 1 25 in America: days, not hours, count.
    const spring = { counts: [1, 0, 4], end: at(3, 31) };
    expect([at(3, 28), at(3, 29), at(3, 30)].map((d) => commitsOn(spring, d))).toEqual([1, 0, 4]);
    const autumn = { counts: [2, 5], end: at(11, 3) };
    expect([at(11, 1), at(11, 2)].map((d) => commitsOn(autumn, d))).toEqual([2, 5]);
  });
});
