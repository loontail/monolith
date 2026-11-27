import { describe, expect, it } from 'vitest';
import { escapeRegex, lineParts, preserveCase, replacer } from './preview';

/** The same table as search.rs `PRESERVE_CASES`: the preview and the core keep the same case. */
const PRESERVE_CASES: readonly (readonly [string, string, string])[] = [
  ['foo', 'bar', 'bar'],
  ['FOO', 'bar', 'BAR'],
  ['Foo', 'bar', 'Bar'],
  ['foo', 'Bar', 'bar'],
  ['Foo', 'bAR', 'BAR'],
  ['fOO', 'Bar', 'bar'],
  ['123', 'Xy', 'Xy'],
  ['foo-bar', 'baz-qux', 'baz-qux'],
  ['Foo-Bar', 'baz-qux', 'Baz-Qux'],
  ['FOO_BAR', 'baz_qux', 'BAZ_QUX'],
  ['foo-Bar', 'baz_qux', 'baz_Qux'],
  ['foo-bar', 'bazqux', 'bazqux'],
  ['FOO-BAR', 'baz', 'BAZ'],
  ['Foo', '', ''],
  ['Ärger', 'öl', 'Öl'],
  ['ÄRGER', 'öl', 'ÖL'],
];

const OPTIONS = { pattern: '', regex: false, caseSensitive: false };

describe('a result line (files-editor.md 2.2)', () => {
  it('keeps the case as the core does', () => {
    for (const [match, text, want] of PRESERVE_CASES) expect(preserveCase(match, text), match).toBe(want);
  });

  it('cuts a line into text, matches and what replaces them', () => {
    const matches = [
      { start: 4, end: 7 },
      { start: 10, end: 13 },
    ];
    // The preview starts at column 2 of the line.
    expect(lineParts('x old y old z', 2, matches)).toEqual([
      { text: 'x ', kind: 'text' },
      { text: 'old', kind: 'match' },
      { text: ' y ', kind: 'text' },
      { text: 'old', kind: 'match' },
      { text: ' z', kind: 'text' },
    ]);
    expect(lineParts('x old', 2, matches, () => 'new')).toEqual([
      { text: 'x ', kind: 'text' },
      { text: 'old', kind: 'match' },
      { text: 'new', kind: 'insert' },
    ]);
    // Two matches side by side stay two.
    expect(
      lineParts('aa', 0, [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
      ]).map((p) => p.kind),
    ).toEqual(['match', 'match']);
    // A match past the preview's end is not drawn; an empty replacement draws nothing.
    expect(lineParts('ab', 0, [{ start: 10, end: 12 }])).toEqual([{ text: 'ab', kind: 'text' }]);
    expect(lineParts('ab', 0, [{ start: 0, end: 1 }], () => '').map((p) => p.kind)).toEqual([
      'match',
      'text',
    ]);
  });

  it('previews regex replacements with groups as the core reads them', () => {
    // The same cases as search.rs: what the preview shows is what is written.
    const rust = { ...OPTIONS, regex: true, pattern: '(\\w)=(?P<v>\\d+)(z)?' };
    for (const [replacement, want] of [
      ['$1_suffix', 'a_suffix'],
      ['$1abc', 'aabc'],
      ['${1}0', 'a0'],
      ['${v}:$1 $$', '12:a $'],
      ['$0!', 'a=12!'],
      ['$price', '$price'],
      ['${nope}', '${nope}'],
      ['$9', '$9'],
      ['[$3]', '[]'],
      ['100$', '100$'],
      ['${', '${'],
    ] as const)
      expect(replacer(rust, replacement)('a=12'), replacement).toBe(want);
    expect(replacer(OPTIONS, '$1')('a=12')).toBe('$1');
    // A pattern the browser cannot read, or a match it does not see: as typed.
    expect(replacer({ ...rust, pattern: '(?i)x' }, '$0!')('x')).toBe('$0!');
    expect(replacer({ ...rust, pattern: '\\w+' }, '<$0>')('слово')).toBe('<$0>');
  });

  it('keeps the case of each match when asked', () => {
    expect(replacer(OPTIONS, 'new_value', true)('OLD_NAME')).toBe('NEW_VALUE');
    expect(replacer(OPTIONS, 'new_value', true)('Old_Name')).toBe('New_Value');
    expect(replacer(OPTIONS, 'new_value')('OLD_NAME')).toBe('new_value');
    const groups = { ...OPTIONS, regex: true, pattern: '(\\w+)Id' };
    expect(replacer(groups, '${1}Key', true)('UserId')).toBe('UserKey');
  });

  it('escapes a selection for a regular expression', () => {
    const text = 'a.b*(c)[d]{e}|f^g$h+i?j\\k';
    expect(new RegExp(escapeRegex(text), 'u').test(text)).toBe(true);
    expect(escapeRegex('plain words')).toBe('plain words');
  });
});
