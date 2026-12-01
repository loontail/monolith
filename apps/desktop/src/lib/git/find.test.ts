import { describe, expect, it } from 'vitest';
import {
  barDays,
  barIn,
  dayIn,
  dayOf,
  daysAfter,
  filterOf,
  filters,
  kindsOf,
  marksOf,
  NO_CONDITIONS,
  oneDay,
  piecesOf,
  rangeOf,
  type Conditions,
} from './find';

/** Nov 30 2026, 15:00 local. */
const NOW = new Date(2026, 10, 30, 15, 0).getTime();
const at = (month: number, day: number) => new Date(2026, month - 1, day).getTime();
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
    expect(rangeOf({ kind: 'days', days: 7 }, NOW)).toEqual({ since: at(11, 24), until: null });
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

  it('are bars of the whole history, the last one ending today', () => {
    const days = { counts: [4, 0, 1], days: 3 };
    expect(barDays(days, 2, NOW)).toEqual({ from: at(11, 28), to: at(11, 30) });
    expect(barDays(days, 0, NOW)).toEqual({ from: at(11, 22), to: at(11, 24) });
    const one = { counts: [1, 2], days: 1 };
    expect(barDays(one, 1, NOW)).toEqual({ from: at(11, 30), to: at(11, 30) });
    // A time lights the bars it holds a day of; any time lights none.
    const lit = (when: Parameters<typeof barIn>[2]) => days.counts.map((_, i) => barIn(days, i, when, NOW));
    expect(lit({ kind: 'any' })).toEqual([false, false, false]);
    expect(lit({ kind: 'today' })).toEqual([false, false, true]);
    expect(lit({ kind: 'days', days: 7 })).toEqual([true, true, true]);
    expect(lit({ kind: 'range', from: at(11, 25), to: at(11, 25) })).toEqual([false, true, false]);
    expect(lit({ kind: 'range', from: null, to: at(11, 24) })).toEqual([true, false, false]);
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

  it('read the days of the date fields', () => {
    expect(dayIn('2026-11-01')).toBe(at(11, 1));
    expect(dayIn(' 2026-11-29 ')).toBe(at(11, 29));
    expect(dayIn('7d')).toBeNull();
    expect(dayIn('today')).toBeNull();
    expect(dayIn('')).toBeNull();
  });
});
