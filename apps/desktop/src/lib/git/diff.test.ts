import { describe, expect, it } from 'vitest';
import { diffCounts, diffRows, parseDiff } from './diff';

describe('parseDiff (W4-04)', () => {
  it('reads hunks with their line numbers', () => {
    const text = [
      'diff --git a/src/lib.rs b/src/lib.rs',
      'index 1111..2222 100644',
      '--- a/src/lib.rs',
      '+++ b/src/lib.rs',
      '@@ -1,3 +1,4 @@',
      ' pub mod a;',
      '-pub mod b;',
      '+pub mod b2;',
      '+pub mod c;',
      ' pub mod d;',
      '@@ -10 +11 @@ fn x()',
      '-old',
      '+new',
      '\\ No newline at end of file',
      '',
    ].join('\n');
    const diff = parseDiff(text);
    expect(diff.hunks).toHaveLength(2);
    expect(diff.hunks[1]).toMatchObject({ oldStart: 10, oldLines: 1, newStart: 11, newLines: 1 });
    expect(diffCounts(diff)).toEqual({ added: 3, removed: 2 });
    const rows = diffRows(diff);
    expect(rows[0]).toEqual({ kind: 'hunk', text: '@@ -1,3 +1,4 @@' });
    expect(rows[3]).toEqual({ kind: 'add', old: null, new: 2, text: 'pub mod b2;' });
    expect(rows.filter((r) => r.kind !== 'hunk')).toHaveLength(7);
  });

  it('notes renames, new, deleted and binary files', () => {
    expect(
      parseDiff('diff --git a/a b/b\nsimilarity index 90%\nrename from a\nrename to b\n').renamedFrom,
    ).toBe('a');
    expect(parseDiff('diff --git a/x b/x\nnew file mode 100644\n').newFile).toBe(true);
    expect(parseDiff('diff --git a/x b/x\ndeleted file mode 100644\n').deleted).toBe(true);
    const bin = parseDiff('diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n');
    expect(bin.binary).toBe(true);
    expect(bin.hunks).toEqual([]);
    expect(parseDiff('old mode 100644\nnew mode 100755\n').notes).toHaveLength(2);
  });

  it('shows a combined diff as plain lines', () => {
    const diff = parseDiff('diff --cc x\n@@@ -1,1 -1,1 +1,1 @@@\n- a\n -b\n++c\n');
    expect(diff.plain).toHaveLength(4);
    expect(diffRows(diff)[0]).toMatchObject({ kind: 'context', text: '@@@ -1,1 -1,1 +1,1 @@@' });
  });
});
