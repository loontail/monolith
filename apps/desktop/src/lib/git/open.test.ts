// Where a double click on a changed file's row opens it: the diff of the row in the file's tab, from
// the line of its first change.

import { describe, expect, it } from 'vitest';
import type { DiffSource, FileDiff } from './api';
import { firstChange, tabDiff, tabSource } from './open';

type Kind = 'context' | 'add' | 'del';
const line = (kind: Kind, old: number | null, now: number | null) => ({
  kind,
  old,
  new: now,
  text: '',
  noNewline: false,
});
const hunk = (newStart: number, lines: ReturnType<typeof line>[]): FileDiff['hunks'][number] => ({
  oldStart: newStart,
  newStart,
  section: '',
  lines,
});

describe('the first change of a diff', () => {
  it('is the first added line, past the context above it', () => {
    const diff = {
      hunks: [
        hunk(47, [
          line('context', 47, 47),
          line('context', 48, 48),
          line('add', null, 49),
          line('add', null, 50),
        ]),
        hunk(90, [line('add', null, 90)]),
      ],
    };
    expect(firstChange(diff)).toBe(49);
  });

  it('is where a deleted line stood, in the file as it is now', () => {
    const diff = {
      hunks: [hunk(10, [line('context', 10, 10), line('del', 11, null), line('add', null, 11)])],
    };
    expect(firstChange(diff)).toBe(11);
    // A run deleted at the top of the file.
    expect(firstChange({ hunks: [hunk(0, [line('del', 1, null)])] })).toBe(1);
  });

  it('is none where no line changed', () => {
    expect(firstChange({ hunks: [] })).toBeNull();
  });
});

describe('the diff a file’s tab shows for a row', () => {
  it('is the row’s own: of the work tree, the index, or of a commit', () => {
    const sources: DiffSource[] = [
      { kind: 'work', path: 'a.rs', from: null },
      { kind: 'unstaged', path: 'a.rs', from: 'old.rs' },
      { kind: 'staged', path: 'a.rs', from: null },
      { kind: 'untracked', path: 'a.rs' },
      { kind: 'conflict', path: 'a.rs' },
      { kind: 'commit', id: 'c1', path: 'a.rs', from: 'old.rs' },
      { kind: 'range', oldest: 'c0', id: 'c1', path: 'a.rs', from: null },
      { kind: 'stash', oid: 's1', path: 'a.rs', from: null },
    ];
    for (const source of sources) expect(tabDiff('a.rs', tabSource(source))).toEqual(source);
  });
});
