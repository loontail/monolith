import { describe, expect, it } from 'vitest';
import { blocksIn, hasMarkers, splitLines, take } from './markers';

const merge = [
  'fn a() {}',
  '<<<<<<< HEAD',
  'let x = 1;',
  '=======',
  'let x = 2;',
  'let y = 3;',
  '>>>>>>> task/git-hunks',
  'fn b() {}',
  '',
].join('\n');

const diff3 = ['<<<<<<< ours', 'one', '||||||| base', 'zero', '=======', 'two', '>>>>>>> theirs'].join(
  '\r\n',
);

describe('conflict markers (2.10)', () => {
  it('finds the sides and their names in the merge layout', () => {
    const [block, ...rest] = blocksIn(splitLines(merge).lines);
    expect(rest).toEqual([]);
    expect(block).toEqual({
      start: 1,
      end: 6,
      size: 7,
      current: { from: 2, to: 3 },
      base: null,
      incoming: { from: 4, to: 6 },
      currentLabel: 'HEAD',
      baseLabel: null,
      incomingLabel: 'task/git-hunks',
    });
  });

  it('finds the base of diff3 and zdiff3, also with CRLF', () => {
    const [block] = blocksIn(splitLines(diff3).lines);
    expect(block?.base).toEqual({ from: 3, to: 4 });
    expect(block?.baseLabel).toBe('base');
    expect(block?.current).toEqual({ from: 1, to: 2 });
    expect(block?.incoming).toEqual({ from: 5, to: 6 });
  });

  it('keeps the longer markers of a nested conflict as text', () => {
    const nested = [
      '<<<<<<< ours',
      'a',
      '||||||| merged common ancestors',
      '<<<<<<<<< Temporary merge branch 1',
      'b',
      '=========',
      'c',
      '>>>>>>>>> Temporary merge branch 2',
      '=======',
      'd',
      '>>>>>>> theirs',
    ];
    const blocks = blocksIn(nested);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.base).toEqual({ from: 3, to: 8 });
    expect(blocks[0]?.incoming).toEqual({ from: 9, to: 10 });
  });

  it('is no block without its closing marker, or with markers of another length', () => {
    expect(blocksIn(['<<<<<<< a', 'x', '=======', 'y'])).toEqual([]);
    expect(blocksIn(['<<<<<<<< a', 'x', '=======', 'y', '>>>>>>> b'])).toEqual([]);
    expect(blocksIn(['<<<<<<<x', '=======', '>>>>>>>'])).toEqual([]);
    expect(hasMarkers('nothing here\n')).toBe(false);
    expect(hasMarkers(merge)).toBe(true);
  });

  it('takes one side, the other, or both, keeping the line breaks', () => {
    const [block] = blocksIn(splitLines(merge).lines);
    if (!block) throw new Error('no block');
    expect(take(merge, block, 'current')).toBe('fn a() {}\nlet x = 1;\nfn b() {}\n');
    expect(take(merge, block, 'incoming')).toBe('fn a() {}\nlet x = 2;\nlet y = 3;\nfn b() {}\n');
    expect(take(merge, block, 'both')).toBe('fn a() {}\nlet x = 1;\nlet x = 2;\nlet y = 3;\nfn b() {}\n');
    const [crlf] = blocksIn(splitLines(diff3).lines);
    if (!crlf) throw new Error('no block');
    // The block was the end of the file: so is the side that takes its place.
    expect(take(diff3, crlf, 'both')).toBe('one\r\ntwo');
  });

  it('takes every block of a file one after the other', () => {
    const two = `${merge}${merge}`;
    let text = two;
    for (;;) {
      const [first] = blocksIn(splitLines(text).lines);
      if (!first) break;
      text = take(text, first, 'incoming');
    }
    expect(text).toBe('fn a() {}\nlet x = 2;\nlet y = 3;\nfn b() {}\n'.repeat(2));
  });
});
