import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { rangeMention, selectedLines } from './ranges';

const state = (anchor: number, head: number) =>
  EditorState.create({ doc: 'one\ntwo\nthree\nfour\n', selection: EditorSelection.single(anchor, head) });

describe('ranges as drafts', () => {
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
});
