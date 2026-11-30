import { describe, expect, it } from 'vitest';
import {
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
  readConditions,
  takeWords,
  type Conditions,
} from './find';

/** Nov 30 2026, 15:00 local. */
const NOW = new Date(2026, 10, 30, 15, 0).getTime();
const at = (month: number, day: number) => new Date(2026, month - 1, day).getTime();
const c = (more: Partial<Conditions> = {}): Conditions => ({ ...NO_CONDITIONS, ...more });

describe('the conditions of Find', () => {
  it('count the kinds that filter; the text in the changes not before it is looked for', () => {
    expect(kindsOf(c())).toBe(0);
    expect(filters(c())).toBe(false);
    expect(kindsOf(c({ text: 'resize' }))).toBe(1);
    expect(kindsOf(c({ text: 'resize', changes: true }))).toBe(0);
    expect(kindsOf(c({ text: 'resize', look: [] }))).toBe(0);
    const many = c({
      text: 'x',
      when: { kind: 'today' },
      authors: [{ key: 'kim@x', name: 'Kim' }],
      paths: ['crates/'],
      merges: 'only',
    });
    expect(kindsOf(many)).toBe(5);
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
  });

  it("become the core's filter", () => {
    const filter = filterOf(
      c({
        text: ' resize ',
        look: ['messages'],
        authors: [{ key: 'kim@x', name: 'Kim' }],
        merges: 'without',
      }),
      NOW,
    );
    expect(filter).toEqual({
      text: 'resize',
      lookIn: { messages: true, hashes: false, authors: false },
      case: false,
      regex: false,
      authors: ['kim@x'],
      since: null,
      until: null,
      paths: [],
      merges: 'without',
    });
    expect(filterOf(c({ text: 'clamp(', changes: true }), NOW).text).toBe('');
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
    expect(marksOf(subject, c({ text: 'resize', changes: true }))).toEqual([]);
    expect(piecesOf('a resize b', [[2, 8]])).toEqual([
      { text: 'a ', hit: false },
      { text: 'resize', hit: true },
      { text: ' b', hit: false },
    ]);
  });

  it('read days as they are typed', () => {
    expect(dayIn('today', NOW)).toBe(at(11, 30));
    expect(dayIn('yesterday', NOW)).toBe(at(11, 29));
    expect(dayIn('7d', NOW)).toBe(at(11, 24));
    expect(dayIn('2 weeks', NOW)).toBe(at(11, 17));
    expect(dayIn('2026-11-01', NOW)).toBe(at(11, 1));
    expect(dayIn('soon', NOW)).toBeNull();
  });

  it('take typed words out of the text, each once it is followed by a space', () => {
    const authors = [{ key: 'kim@x', name: 'Kim Lee', email: 'kim@x' }];
    expect(takeWords('author:kim', c(), NOW, false, authors)).toBeNull();
    const kim = takeWords('author:kim resize', c(), NOW, false, authors);
    expect(kim?.text).toBe('resize');
    expect(kim?.set.authors).toEqual([{ key: 'kim@x', name: 'Kim Lee' }]);
    const all = takeWords(
      'since:7d until:2026-11-29 path:crates/pty/ merges:only in:changes branch:main clamp(',
      c(),
      NOW,
      true,
    );
    expect(all?.text).toBe('clamp(');
    expect(all?.set).toMatchObject({
      when: { kind: 'range', from: at(11, 24), to: at(11, 29) },
      paths: ['crates/pty/'],
      merges: 'only',
      changes: true,
    });
    expect(all?.branches).toEqual(['main']);
    // An author nobody counted is kept as typed; a word that means nothing stays in the text.
    expect(takeWords('author:Ann ', c(), NOW, false)?.set.authors).toEqual([{ key: 'ann', name: 'Ann' }]);
    expect(takeWords('since:soon x', c(), NOW, true)).toBeNull();
  });

  it('are kept and read back, what is no condition left out', () => {
    const kept = c({ text: 'x', authors: [{ key: 'k', name: 'K' }], when: { kind: 'days', days: 7 } });
    expect(readConditions(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(
      readConditions({ look: ['messages', 'bogus'], merges: 'some', when: { kind: 'days' } }),
    ).toMatchObject({
      look: ['messages'],
      merges: 'all',
      when: { kind: 'any' },
    });
    expect(readConditions(null)).toBeNull();
  });
});
