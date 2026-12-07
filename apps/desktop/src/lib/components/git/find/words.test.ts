import { describe, expect, it } from 'vitest';
import { NO_CONDITIONS } from '$lib/git/find';
import { soloOf } from '$lib/git/solo';
import { filtersWords, spanUnit, spanWords, whenChip, whenWords } from './words';

const NOW = new Date(2026, 10, 24, 19, 30).getTime();
const at = (month: number, day: number, year = 2026) => new Date(year, month - 1, day).getTime();
const span = (from: number, to: number) => spanWords(from, to, NOW, 'en-US');

describe('what the Date chip says', () => {
  it('writes fixed days once each, the year only where it is not this one', () => {
    expect(span(at(11, 9), at(11, 20))).toBe('Nov 9 – 20');
    expect(span(at(10, 26), at(11, 13))).toBe('Oct 26 – Nov 13');
    expect(span(at(6, 2, 2025), at(7, 18, 2025))).toBe('Jun 2 – Jul 18, 2025');
    expect(span(at(12, 20, 2025), at(1, 5))).toBe('Dec 20, 2025 – Jan 5, 2026');
    expect(span(at(11, 19), at(11, 19))).toBe('Nov 19');
    expect(span(at(11, 20), at(11, 9))).toBe('Nov 9 – 20');
  });

  it('names a rolling time, which moves with today', () => {
    expect(whenChip({ kind: 'last', n: 2, span: 'weeks' })).toBe('2 weeks');
    expect(whenChip({ kind: 'last', n: 7, span: 'days' })).toBe('7 days');
    expect(whenChip({ kind: 'last', n: 1, span: 'months' })).toBe('1 month');
    expect(whenChip({ kind: 'year' })).toBe('This year');
    expect(whenChip({ kind: 'today' })).toBe('Today');
    expect(whenChip({ kind: 'yesterday' })).toBe('Yesterday');
    expect(whenChip({ kind: 'tag', name: 'v0.4.0', at: NOW })).toBe('Since v0.4.0');
    expect(whenWords({ kind: 'last', n: 18, span: 'months' })).toBe('Last 18 months');
    expect([spanUnit('weeks', 1), spanUnit('weeks', 2), spanUnit('days', 1)]).toEqual([
      'week',
      'weeks',
      'day',
    ]);
  });
});

describe('what the Filters button says', () => {
  it('names each filter that is set, as its row does, and Only matches; nothing while none is', () => {
    expect(filtersWords(NO_CONDITIONS, null, false)).toBe('');
    // The text is the field's, not a filter.
    expect(filtersWords({ ...NO_CONDITIONS, text: 'resize' }, null, false)).toBe('');
    const set = {
      ...NO_CONDITIONS,
      authors: [
        { key: 'kim', name: 'Kim' },
        { key: 'sam', name: 'Sam' },
      ],
      when: { kind: 'last', n: 7, span: 'days' } as const,
    };
    expect(filtersWords(set, soloOf(null, 'local task/git-hunks', false), true)).toBe(
      'Kim, Sam · 7 days · task/git-hunks · Only matches',
    );
  });
});
