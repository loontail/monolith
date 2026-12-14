import { describe, expect, it } from 'vitest';
import { searchedOf, typedAt, withoutWord, withWord } from './query';

describe("the filters' words in Find's field", () => {
  it('finds the word the caret is in, its kind and what follows it', () => {
    expect(typedAt('author:', 7)).toEqual({ kind: 'author', query: '', start: 0, end: 7 });
    expect(typedAt('fix Author:ki', 13)).toEqual({ kind: 'author', query: 'ki', start: 4, end: 13 });
    expect(typedAt('@sam', 2)).toEqual({ kind: 'author', query: 'sam', start: 0, end: 4 });
    expect(typedAt('resize date:7', 13)?.kind).toBe('date');
    expect(typedAt('branch:main x', 11)).toEqual({ kind: 'branch', query: 'main', start: 0, end: 11 });
    // Not at a word's start, or the caret past its word: none.
    expect(typedAt('mail@work', 9)).toBeNull();
    expect(typedAt('author:kim fix', 14)).toBeNull();
    expect(typedAt('resize', 6)).toBeNull();
  });

  it('looks for the text without them, as typed where there are none', () => {
    expect(searchedOf('resize  test ')).toBe('resize  test ');
    expect(searchedOf('author:')).toBe('');
    expect(searchedOf('fix author:kim  draft')).toBe('fix draft');
    expect(searchedOf('@sam resize')).toBe('resize');
    expect(searchedOf('a@b.c')).toBe('a@b.c');
  });

  it('takes a picked word out and types one at the caret', () => {
    const word = typedAt('fix author:ki draft', 13);
    expect(word && withoutWord('fix author:ki draft', word)).toEqual({ text: 'fix draft', caret: 4 });
    const alone = typedAt('author:ki', 9);
    expect(alone && withoutWord('author:ki', alone)).toEqual({ text: '', caret: 0 });
    expect(withWord('', 0, 'date')).toEqual({ text: 'date:', caret: 5 });
    expect(withWord('fix', 3, 'branch')).toEqual({ text: 'fix branch:', caret: 11 });
    expect(withWord('fix ', 4, 'author')).toEqual({ text: 'fix author:', caret: 11 });
  });
});
