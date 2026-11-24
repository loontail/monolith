import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { appendBlock, commentsDraft, rangeMention, selectedLines } from './ranges';

const state = (anchor: number, head: number) =>
  EditorState.create({ doc: 'one\ntwo\nthree\nfour\n', selection: EditorSelection.single(anchor, head) });

describe('ranges and comments as drafts (W4-03)', () => {
  it('names exactly the selected lines', () => {
    expect(selectedLines(state(0, 0))).toEqual({ from: 1, to: 1 });
    // From inside line 1 to inside line 3, in either direction.
    expect(selectedLines(state(1, 10))).toEqual({ from: 1, to: 3 });
    expect(selectedLines(state(10, 1))).toEqual({ from: 1, to: 3 });
    // Whole lines 2 and 3: the caret sits at the start of line 4, which is not selected.
    expect(selectedLines(state(4, 14))).toEqual({ from: 2, to: 3 });
    expect(selectedLines(state(4, 4))).toEqual({ from: 2, to: 2 });
  });

  it('writes a range as @path#a-b', () => {
    expect(rangeMention('src/main.rs', { from: 2, to: 3 })).toBe('@src/main.rs#2-3');
    expect(rangeMention('my notes/a.md', { from: 5, to: 5 })).toBe('@"my notes/a.md#5-5"');
  });

  it('compiles the comments into one draft and keeps what the user typed', () => {
    const text = commentsDraft(
      [
        { path: 'C:\\app\\src\\main.rs', line: 12, text: '    let b = 2;', comment: ' use a constant ' },
        { path: 'C:/app/my notes/a.md', line: 3, text: '', comment: 'typo' },
        { path: 'D:\\other\\x.rs', line: null, text: 'a `b`', comment: 'why?' },
      ],
      'C:\\app',
    );
    expect(text).toBe(
      'Review comments:\n' +
        '- @src/main.rs#12-12 (`let b = 2;`): use a constant\n' +
        '- @"my notes/a.md#3-3": typo\n' +
        "- @D:\\other\\x.rs (`a 'b'`): why?\n",
    );
    expect(appendBlock('', text)).toBe(text);
    expect(appendBlock('Please fix these. \n', text)).toBe(`Please fix these.\n\n${text}`);
  });
});
