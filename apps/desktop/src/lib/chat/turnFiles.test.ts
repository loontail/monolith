// The files a turn changed, from the CLI's own patches.

import { describe, expect, it } from 'vitest';
import type { StructuredResult } from './events';
import {
  buildTurns,
  editChanges,
  editPath,
  type EditLike,
  firstAdded,
  firstLine,
  type TurnChange,
} from './turnFiles';

const structured = (patch: unknown, extra: Record<string, unknown> = {}): StructuredResult =>
  ({ v: 1, kind: 'edit', tool: 'Edit', filePath: 'C:\\p\\a.txt', patch, ...extra }) as StructuredResult;

function edit(key: string, path: string, patch: unknown, turn = 0): EditLike {
  return {
    key,
    name: 'Edit',
    input: { file_path: path, old_string: 'x', new_string: 'y' },
    result: { structured: structured(patch, { filePath: path }) },
    startedAt: 1000 + turn,
    turn,
  };
}

const HUNK_1 = {
  oldStart: 1,
  oldLines: 3,
  newStart: 1,
  newLines: 3,
  lines: [' a line 1', '-a line 2', '+a line 2 (changed)', ' a line 3'],
};
const HUNK_2 = {
  oldStart: 9,
  oldLines: 2,
  newStart: 9,
  newLines: 3,
  lines: [' a line 9', '+added', ' a line 10'],
};

const one = (e: EditLike) => editChanges(e)[0] as TurnChange;

describe('the files a turn changed', () => {
  it('are a chat’s edits by turn, newest first, and by file in the order first edited', () => {
    const turns = buildTurns([
      edit('t1', 'C:\\p\\a.txt', [HUNK_1], 0),
      edit('t2', 'C:\\p\\b.txt', [HUNK_2], 1),
      edit('t3', 'C:\\P\\A.txt', [HUNK_2], 1),
      edit('t4', 'C:\\p\\b.txt', [HUNK_1], 1),
    ]);
    expect(turns.map((t) => [t.turn, t.at])).toEqual([
      [1, 1001],
      [0, 1000],
    ]);
    const [latest] = turns;
    expect(latest?.files.map((f) => f.path)).toEqual(['C:\\p\\b.txt', 'C:\\P\\A.txt']);
    expect(latest?.files[0]?.changes.map((c) => c.id)).toEqual(['t2#0', 't4#0']);
    expect([latest?.added, latest?.removed]).toEqual([3, 1]);
  });

  it('take their changes from the patch, a created file, the tool’s own strings, or none', () => {
    expect(editChanges(edit('h', 'C:\\p\\a.txt', [HUNK_1, HUNK_2])).map((c) => [c.id, c.kind])).toEqual([
      ['h#0', 'hunk'],
      ['h#1', 'hunk'],
    ]);
    const created: EditLike = {
      key: 'w',
      name: 'Write',
      input: { file_path: 'C:\\p\\new.rs', content: 'fn a() {}\nfn b() {}\n' },
      result: {
        structured: {
          v: 1,
          kind: 'write',
          tool: 'Write',
          type: 'create',
          filePath: 'C:\\p\\new.rs',
          patch: [],
        },
      },
    };
    expect([one(created).kind, one(created).added, one(created).hunk?.lines]).toEqual([
      'created',
      2,
      ['+fn a() {}', '+fn b() {}'],
    ]);
    expect(buildTurns([created])[0]?.files[0]?.created).toBe(true);
    // No structured result: the Edit's own strings.
    const strings = one({
      key: 'e',
      name: 'Edit',
      input: { file_path: 'C:\\p\\a.txt', old_string: 'foo', new_string: 'bar\nbaz' },
    });
    expect([strings.kind, strings.hunk?.lines, strings.added, strings.removed]).toEqual([
      'hunk',
      ['-foo', '+bar', '+baz'],
      2,
      1,
    ]);
    const several = editChanges({
      key: 'm',
      name: 'MultiEdit',
      input: {
        file_path: 'C:\\p\\a.txt',
        edits: [
          { old_string: 'a', new_string: 'b' },
          { old_string: 'c', new_string: 'd' },
        ],
      },
    });
    expect(several.map((c) => c.id)).toEqual(['m#0', 'm#1']);
    // replace_all, a notebook and a cut patch have nothing to show.
    expect(
      one({
        key: 'r',
        name: 'Edit',
        input: { file_path: 'a', old_string: 'a', new_string: 'b', replace_all: true },
      }).kind,
    ).toBe('opaque');
    expect(one({ key: 'n', name: 'NotebookEdit', input: { notebook_path: 'C:\\p\\n.ipynb' } }).kind).toBe(
      'opaque',
    );
    const cut = {
      key: 'c',
      name: 'Edit',
      input: { file_path: 'C:\\p\\a.txt' },
      result: { structured: structured([HUNK_1], { patchTruncated: true }) },
    };
    expect(one(cut).kind).toBe('opaque');
  });

  it('are named by the input, or by the result where the store cut the input', () => {
    const big: EditLike = {
      key: 'b',
      name: 'Write',
      input: { bytes: 900000 },
      result: {
        structured: structured([HUNK_1], { kind: 'write', type: 'update', filePath: 'C:\\p\\big.txt' }),
      },
    };
    expect(editPath(big)).toBe('C:\\p\\big.txt');
    expect(buildTurns([big])[0]?.files[0]?.path).toBe('C:\\p\\big.txt');
    expect(editPath({ key: 'n', name: 'NotebookEdit', input: { notebook_path: 'C:\\p\\n.ipynb' } })).toBe(
      'C:\\p\\n.ipynb',
    );
    expect(buildTurns([{ key: 'x', name: 'Edit', input: {} }])).toEqual([]);
  });

  it('start at the top-most line their patches changed', () => {
    const [turn] = buildTurns([
      edit('t1', 'C:\\p\\a.txt', [HUNK_2], 0),
      edit('t2', 'C:\\p\\a.txt', [HUNK_1], 0),
    ]);
    // Line 9 is context: the change is the line added after it.
    expect(firstLine({ changes: editChanges(edit('t', 'C:\\p\\a.txt', [HUNK_2])) })).toBe(10);
    expect(turn?.files[0] && firstLine(turn.files[0])).toBe(2);
    // An Edit's own strings know no line.
    const strings = editChanges({
      key: 'e',
      name: 'Edit',
      input: { file_path: 'C:\\p\\a.txt', old_string: 'foo', new_string: 'bar' },
    });
    expect(firstLine({ changes: strings })).toBeNull();
    // Then what it wrote finds the line: the first that is not blank.
    const wrote = editChanges({
      key: 'w',
      name: 'Edit',
      input: { file_path: 'C:\\p\\a.txt', old_string: 'x', new_string: '\n    let n = 1;\nx' },
    });
    expect(firstAdded({ changes: wrote })).toBe('    let n = 1;');
    expect(firstAdded({ changes: [] })).toBeNull();
  });
});
