import { describe, expect, it } from 'vitest';
import type { FileDiff, Hunk } from './api';
import { diffCounts, diffNotes, diffRows, hunksOf } from './diff';

const diff = (over: Partial<FileDiff> = {}): FileDiff => ({
  path: 'src/lib.rs',
  from: null,
  what: 'text',
  rev: 'r',
  hunks: [],
  truncated: false,
  oldMode: null,
  newMode: null,
  oldSize: null,
  newSize: null,
  submodule: null,
  image: false,
  ...over,
});

const hunk = (oldStart: number, newStart: number, lines: string[]): Hunk => {
  let o = oldStart;
  let n = newStart;
  return {
    oldStart,
    newStart,
    section: 'fn x()',
    lines: lines.map((l) => {
      const kind = l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : 'context';
      return {
        kind,
        old: kind === 'add' ? null : o++,
        new: kind === 'del' ? null : n++,
        text: l.slice(1),
        noNewline: l.endsWith('end'),
      };
    }),
  };
};

describe('a diff as rows (W4-04)', () => {
  it('keeps the line numbers of both sides', () => {
    const d = diff({
      hunks: [
        hunk(1, 1, [' pub mod a;', '-pub mod b;', '+pub mod b2;', '+pub mod c;', ' pub mod d;']),
        hunk(10, 11, ['-old', '+new end']),
      ],
    });
    expect(hunksOf(d)[0]).toMatchObject({ oldStart: 1, oldLines: 3, newStart: 1, newLines: 4 });
    expect(hunksOf(d)[1]?.lines).toEqual(['-old', '+new end', '\\ No newline at end of file']);
    expect(diffCounts(d)).toEqual({ added: 3, removed: 2 });
    const rows = diffRows(d);
    expect(rows[0]).toEqual({ kind: 'hunk', text: '@@ -1,3 +1,4 @@' });
    expect(rows[3]).toEqual({ kind: 'add', old: null, new: 2, text: 'pub mod b2;' });
    expect(rows.filter((r) => r.kind !== 'hunk')).toHaveLength(7);
  });

  it('takes text as text, marks at its start included', () => {
    const d = diff({ hunks: [hunk(1, 1, ['+-- a', '-+b', ' \\ c'])] });
    expect(diffRows(d).slice(1)).toEqual([
      { kind: 'add', old: null, new: 1, text: '-- a' },
      { kind: 'del', old: 1, new: null, text: '+b' },
      { kind: 'context', old: 2, new: 2, text: '\\ c' },
    ]);
  });

  it('notes a changed mode', () => {
    expect(diffNotes(diff({ oldMode: '100644', newMode: '100755' }))).toEqual(['100644 → 100755']);
    expect(diffNotes(diff({ oldMode: '100644', newMode: '100644' }))).toEqual([]);
    expect(diffNotes(diff())).toEqual([]);
    expect(diffRows(diff())).toEqual([]);
  });
});
