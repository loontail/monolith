// The words that changed in a changed line: paired lines compared word by word, the stretches each
// does not share marked, nothing where the two have little in common; and a line's runs cut there.

import { describe, expect, it } from 'vitest';
import { changedWords, LineWords, MOST_WORDS, pairsOf, stretchesOf, wordsOf, type Span } from './diffWords';

/** The text of each stretch. */
const marked = (text: string, spans: readonly Span[] | null | undefined) =>
  (spans ?? []).map(([a, b]) => text.slice(a, b));

describe('the words of a line', () => {
  it('are names and numbers whole, runs of spaces, and every other character alone', () => {
    expect(wordsOf('  let x_1 = f(8 * 1024);')).toEqual([
      '  ',
      'let',
      ' ',
      'x_1',
      ' ',
      '=',
      ' ',
      'f',
      '(',
      '8',
      ' ',
      '*',
      ' ',
      '1024',
      ')',
      ';',
    ]);
    expect(wordsOf('')).toEqual([]);
  });
});

describe('the words that changed', () => {
  it('are what each line does not share with the other', () => {
    const [old, now] = ['const RING: usize = 4096;', 'const RING: usize = 8 * 1024;'];
    const changes = changedWords(old, now);
    expect(marked(old, changes?.old)).toEqual(['4096']);
    // The spaces between the new words are part of the change.
    expect(marked(now, changes?.new)).toEqual(['8 * 1024']);
  });

  it('mark each stretch apart, a word renamed and words added', () => {
    const [old, now] = [
      '    Replay::new(&self.ring)',
      '    Replay::sized(&self.ring, self.last_size.load())',
    ];
    const changes = changedWords(old, now);
    expect(marked(old, changes?.old)).toEqual(['new']);
    expect(marked(now, changes?.new)).toEqual(['sized', ', self.last_size.load()']);
  });

  it('mark nothing in lines that are not one line changed, or too long, or the same', () => {
    expect(changedWords('let total = items.len();', 'return Err(Problem::Gone);')).toBeNull();
    const long = Array.from({ length: MOST_WORDS }, (_, i) => `w${i}`).join(' ');
    expect(changedWords(long, `${long} more`)).toBeNull();
    expect(changedWords('same', 'same')).toBeNull();
  });

  it('mark only the added end of a line that grew', () => {
    const changes = changedWords('call(a)', 'call(a, b)');
    expect(changes?.old).toEqual([]);
    expect(marked('call(a, b)', changes?.new)).toEqual([', b']);
  });
});

describe('the pairs of a diff', () => {
  it('pair the removed lines of a run with the added ones in order', () => {
    const kinds = ['context', 'del', 'del', 'add', 'context', 'del', 'add', 'add', 'add'];
    const pairs = pairsOf(kinds.map((kind) => ({ kind, text: '' })));
    expect([...pairs]).toEqual([
      [1, 3],
      [3, 1],
      [5, 6],
      [6, 5],
    ]);
  });

  it('are worked out as a line is asked for, both lines of the pair at once', () => {
    const words = new LineWords([
      { kind: 'context', text: 'fn f() {' },
      { kind: 'del', text: '    let x = 1;' },
      { kind: 'add', text: '    let x = 2;' },
      { kind: 'hunk', text: '@@' },
      { kind: 'fold' },
    ]);
    expect(marked('    let x = 2;', words.of(2))).toEqual(['2']);
    expect(marked('    let x = 1;', words.of(1))).toEqual(['1']);
    expect([words.of(0), words.of(3), words.of(4), words.of(9)]).toEqual([null, null, null, null]);
  });
});

describe('a line cut where its changes are', () => {
  it('keeps the runs’ roles and text, in order', () => {
    const runs = [
      { text: 'let', token: 'keyword' },
      { text: ' x = ', token: null },
      { text: '81', token: 'number' },
      { text: ';', token: null },
    ];
    // From the space before x to the 8 of 81.
    expect(stretchesOf('let x = 81;', runs, [[3, 9]])).toEqual([
      { changed: false, runs: [{ text: 'let', token: 'keyword' }] },
      {
        changed: true,
        runs: [
          { text: ' x = ', token: null },
          { text: '8', token: 'number' },
        ],
      },
      {
        changed: false,
        runs: [
          { text: '1', token: 'number' },
          { text: ';', token: null },
        ],
      },
    ]);
  });

  it('cuts plain text the same, and leaves a line without changes whole', () => {
    expect(stretchesOf('ab cd', null, [[3, 5]])).toEqual([
      { changed: false, runs: [{ text: 'ab ', token: null }] },
      { changed: true, runs: [{ text: 'cd', token: null }] },
    ]);
    expect(stretchesOf('ab', null, null)).toEqual([{ changed: false, runs: [{ text: 'ab', token: null }] }]);
  });
});
