import { describe, expect, it } from 'vitest';
import type { MergeText } from '../api';
import {
  follow,
  hunkState,
  keptText,
  modelOf,
  NO_PICKS,
  outputOf,
  pickedLines,
  readKept,
  splitText,
  toggleHunk,
  toggleLine,
  wholeSide,
} from './model';

/** Two conflicts; the second is the file's end, and B's last line has no break. */
const MERGE: MergeText = {
  current: 'top\nmine\nmine too\nmiddle\none\n',
  incoming: 'top\ntheirs\nmiddle\ntwo',
  pieces: [
    { kind: 'clean', text: 'top\n' },
    { kind: 'conflict', current: { from: 1, to: 3 }, incoming: { from: 1, to: 2 } },
    { kind: 'clean', text: 'middle\n' },
    { kind: 'conflict', current: { from: 4, to: 5 }, incoming: { from: 3, to: 4 } },
  ],
  rebuilt: false,
};

describe('the merge tool’s model', () => {
  it('splits a text as git does, its line breaks aside', () => {
    expect(splitText('a\r\nb\n')).toEqual({ lines: ['a', 'b'], ends: true });
    expect(splitText('a\nb')).toEqual({ lines: ['a', 'b'], ends: false });
    expect(splitText('')).toEqual({ lines: [], ends: false });
    expect(splitText('\n')).toEqual({ lines: [''], ends: true });
    // A lone carriage return is the line's.
    expect(splitText('a\rb\n').lines).toEqual(['a\rb']);
  });

  it('reads the pieces, the conflicts and the file’s line break', () => {
    const model = modelOf(MERGE);
    expect(model.conflicts).toEqual([
      { a: { from: 1, to: 3 }, b: { from: 1, to: 2 } },
      { a: { from: 4, to: 5 }, b: { from: 3, to: 4 } },
    ]);
    expect(model.pieces.map((p) => p.kind)).toEqual(['clean', 'conflict', 'clean', 'conflict']);
    expect(model.eol).toBe('\n');
    expect(modelOf({ ...MERGE, pieces: [{ kind: 'clean', text: 'a\r\nb\r\n' }] }).eol).toBe('\r\n');
  });

  it('ticks hunks and lines; the sides go in the order they were picked', () => {
    let p = toggleHunk(NO_PICKS, 'b', 1);
    p = toggleLine(p, 'a', 1);
    expect(p).toEqual({ a: [1], b: [0], order: ['b', 'a'] });
    expect(hunkState(p, 'a', 2)).toBe('some');
    p = toggleHunk(p, 'a', 2);
    expect(hunkState(p, 'a', 2)).toBe('all');
    expect(pickedLines(modelOf(MERGE), 0, p).lines).toEqual(['theirs', 'mine', 'mine too']);
    // Out again: a side without lines is no side picked.
    p = toggleLine(toggleLine(p, 'a', 0), 'a', 1);
    expect(p).toEqual({ a: null, b: [0], order: ['b'] });
    // An empty hunk is taken whole: its side has nothing there.
    expect(toggleHunk(NO_PICKS, 'a', 0)).toEqual({ a: [], b: null, order: ['a'] });
    expect(hunkState(toggleHunk(NO_PICKS, 'a', 0), 'a', 0)).toBe('all');
  });

  it('puts each conflict’s picks in its place, a hole where nothing is picked', () => {
    const model = modelOf(MERGE);
    const holes = outputOf(model, []);
    expect(holes.lines).toEqual(['top', '', 'middle', '', '']);
    expect(holes.blocks).toEqual([
      { from: 1, to: 2 },
      { from: 3, to: 4 },
    ]);
    // B's last line has no line break: the file ends without one.
    const all = outputOf(model, [wholeSide('a', 2), wholeSide('b', 1)]);
    expect(all.lines).toEqual(['top', 'mine', 'mine too', 'middle', 'two']);
    expect(all.blocks).toEqual([
      { from: 1, to: 3 },
      { from: 4, to: 5 },
    ]);
    expect(outputOf(model, [NO_PICKS, wholeSide('a', 1)]).lines.at(-1)).toBe('');
  });

  it('follows another text between the conflicts, the same share of the way', () => {
    const anchors = [
      [0, 0, 0],
      [100, 50, 200],
      [120, 90, 240],
      [500, 300, 1000],
    ] as const;
    expect(follow(anchors, 0, 50)).toEqual([50, 25, 100]);
    expect(follow(anchors, 2, 220)).toEqual([110, 70, 220]);
    expect(follow(anchors, 1, 300)).toEqual([500, 300, 1000]);
  });

  it('keeps what the tool holds as text in any encoding, and reads it back for the same conflicts', () => {
    const model = modelOf(MERGE);
    const kept = {
      text: 'top\nmé\nmiddle\n\n',
      blocks: [{ from: 4, to: 7, picks: wholeSide('a', 2), typed: true }],
    };
    const two = { ...kept, blocks: [...kept.blocks, { from: 14, to: 15, picks: NO_PICKS, typed: false }] };
    const text = keptText(two);
    expect(text).toMatch(/^[\x20-\x7e]*$/u);
    expect(readKept(text, model)).toEqual(two);
    // A character beyond the first plane, and DEL, are escaped too.
    const beyond = keptText({ text: '😀\u007f', blocks: [] });
    expect(beyond).toMatch(/^[\x20-\x7e]*$/u);
    expect(JSON.parse(beyond)).toMatchObject({ text: '😀\u007f' });
    expect(readKept(keptText(kept), model), 'another file’s conflicts').toBeNull();
    expect(readKept('top\n<<<<<<< HEAD\n', model), 'last time’s plain text').toBeNull();
    const far = {
      ...two,
      blocks: [{ ...two.blocks[0], picks: { a: [5], b: null, order: ['a'] } }, two.blocks[1]],
    };
    expect(readKept(keptText(far as never), model), 'a line the hunk has not').toBeNull();
  });
});
