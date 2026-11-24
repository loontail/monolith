import { describe, expect, it } from 'vitest';
import type { StructuredResult } from '$lib/chat/events';
import {
  buildTurns,
  editChanges,
  type EditLike,
  joinLines,
  majorityBreak,
  placeChanges,
  revertChange,
  revertChanges,
  type ReviewChange,
  sameCreated,
  splitLines,
} from './review';

const structured = (patch: unknown, extra: Record<string, unknown> = {}): StructuredResult =>
  ({ v: 1, kind: 'edit', tool: 'Edit', filePath: 'C:\\p\\a.txt', patch, ...extra }) as StructuredResult;

function edit(key: string, path: string, patch: unknown, turn = 0, extra: Partial<EditLike> = {}): EditLike {
  return {
    key,
    name: 'Edit',
    input: { file_path: path, old_string: 'x', new_string: 'y' },
    result: { structured: structured(patch, { filePath: path }) },
    startedAt: 1000 + turn,
    turn,
    ...extra,
  };
}

const twelve = (stem: string, eol = '\n') =>
  Array.from({ length: 12 }, (_, i) => `${stem} line ${i + 1}${eol}`).join('');

// The two hunks fake-claude's `editpair` makes in a fresh file (three lines of context).
const HUNK_1 = {
  oldStart: 1,
  oldLines: 6,
  newStart: 1,
  newLines: 6,
  lines: [
    ' a line 1',
    ' a line 2',
    '-a line 3',
    '+a line 3 (changed by fake-claude)',
    ' a line 4',
    ' a line 5',
    ' a line 6',
  ],
};
const HUNK_2 = {
  oldStart: 9,
  oldLines: 4,
  newStart: 9,
  newLines: 5,
  lines: [' a line 9', ' a line 10', ' a line 11', '+added by fake-claude', ' a line 12'],
};
const afterBoth = twelve('a')
  .replace('a line 3\n', 'a line 3 (changed by fake-claude)\n')
  .replace('a line 11\n', 'a line 11\nadded by fake-claude\n');

const changesOf = (e: EditLike) => editChanges(e);
const one = (e: EditLike) => changesOf(e)[0] as ReviewChange;

/** The reverted text, or why not. */
function reverted(source: string, changes: readonly ReviewChange[]): string {
  const r = revertChanges(source, changes);
  return typeof r === 'string' ? `error: ${r}` : r.text;
}

describe('the review queue (W4-03)', () => {
  it('groups a chat’s edits by turn, newest first, and by file in the order first edited', () => {
    const turns = buildTurns([
      edit('t1', 'C:\\p\\a.txt', [HUNK_1], 0),
      edit('t2', 'C:\\p\\b.txt', [HUNK_2], 1),
      edit('t3', 'C:\\P\\A.txt', [HUNK_2], 1),
      edit('t4', 'C:\\p\\b.txt', [HUNK_1], 1),
    ]);
    expect(turns.map((t) => t.turn)).toEqual([1, 0]);
    const [latest] = turns;
    expect(latest?.files.map((f) => f.path)).toEqual(['C:\\p\\b.txt', 'C:\\P\\A.txt']);
    expect(latest?.files[0]?.changes.map((c) => c.id)).toEqual(['t2#0', 't4#0']);
    expect([latest?.added, latest?.removed]).toEqual([3, 1]);
  });

  it('takes changes from the CLI’s patch, a created file, the tool’s own strings, or none', () => {
    expect(
      changesOf(edit('h', 'C:\\p\\a.txt', [HUNK_1, HUNK_2])).map((c) => [c.id, c.kind, c.anywhere]),
    ).toEqual([
      ['h#0', 'hunk', false],
      ['h#1', 'hunk', false],
    ]);
    const created = one({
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
    });
    expect([created.kind, created.added, created.hunk?.lines]).toEqual([
      'created',
      2,
      ['+fn a() {}', '+fn b() {}'],
    ]);
    // No structured result (an older log): the Edit's own strings, found as text.
    const fallback = one({
      key: 'e',
      name: 'Edit',
      input: { file_path: 'C:\\p\\a.txt', old_string: 'foo', new_string: 'bar' },
    });
    expect([fallback.kind, fallback.anywhere, fallback.strings]).toEqual([
      'hunk',
      true,
      { old: 'foo', new: 'bar' },
    ]);
    // replace_all, a notebook and a cut patch can only be marked reviewed.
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
    expect(one(edit('c', 'C:\\p\\a.txt', [HUNK_1], 0, {})).kind).toBe('hunk');
    const cut = {
      key: 'c',
      name: 'Edit',
      input: { file_path: 'C:\\p\\a.txt' },
      result: { structured: structured([HUNK_1], { patchTruncated: true }) },
    };
    expect(one(cut).kind).toBe('opaque');
    // An input the store cut keeps the path in the result.
    const big = buildTurns([
      {
        key: 'b',
        name: 'Write',
        input: { bytes: 900000 },
        result: {
          structured: structured([HUNK_1], { kind: 'write', type: 'update', filePath: 'C:\\p\\big.txt' }),
        },
      },
    ]);
    expect(big[0]?.files[0]?.path).toBe('C:\\p\\big.txt');
  });

  it('reverts one hunk and leaves the other: the file matches the edit it kept', () => {
    const [c1, c2] = changesOf(edit('t', 'C:\\p\\a.txt', [HUNK_1]));
    const second = one(edit('u', 'C:\\p\\a.txt', [HUNK_2]));
    expect(c2).toBeUndefined();
    const back = reverted(afterBoth, [second]);
    expect(back).toBe(twelve('a').replace('a line 3\n', 'a line 3 (changed by fake-claude)\n'));
    expect(reverted(afterBoth, [c1 as ReviewChange, second])).toBe(twelve('a'));
    // Reverting again finds nothing to revert: the change is not there any more.
    expect(reverted(back, [second])).toBe('error: stale');
  });

  it('keeps each line’s own break and the final newline', () => {
    const crlf = afterBoth.replaceAll('\n', '\r\n');
    const mixed = crlf.replace('a line 5\r\n', 'a line 5\n');
    const c = one(edit('t', 'C:\\p\\a.txt', [HUNK_1]));
    expect(reverted(crlf, [c])).toBe(crlf.replace('a line 3 (changed by fake-claude)', 'a line 3'));
    // The context line keeps its LF; the restored line takes the majority (CRLF).
    expect(reverted(mixed, [c])).toBe(mixed.replace('a line 3 (changed by fake-claude)', 'a line 3'));
    // A hunk at the end of a file without a final newline.
    const last = {
      oldStart: 1,
      oldLines: 2,
      newStart: 1,
      newLines: 2,
      lines: [' a', '-b', '\\ No newline at end of file', '+c', '\\ No newline at end of file'],
    };
    expect(reverted('a\nc', [one(edit('l', 'x', [last]))])).toBe('a\nb');
    expect(majorityBreak([])).toBe('\r\n');
  });

  it('finds a change where the patch put it or where it is the only match, and never guesses', () => {
    const at = (newStart: number) =>
      one(
        edit('t', 'p', [
          { oldStart: 5, oldLines: 3, newStart, newLines: 3, lines: [' x', '-old', '+new', ' y'] },
        ]),
      );
    const lines = (...l: string[]) => l.map((x) => `${x}\n`).join('');
    const twice = lines('x', 'new', 'y', '1', '2', '3', 'x', 'new', 'y');
    // Twice: the one exactly where the patch put it, else nothing at all.
    expect(reverted(twice, [at(7)])).toBe(lines('x', 'new', 'y', '1', '2', '3', 'x', 'old', 'y'));
    expect(reverted(twice, [at(5)])).toBe('error: stale');
    // Moved by lines added above, still the only match.
    expect(reverted(lines('a', 'b', 'x', 'new', 'y'), [at(1)])).toBe(lines('a', 'b', 'x', 'old', 'y'));
    // One context line changed since, the other still there.
    expect(reverted(lines('X!', 'new', 'y'), [at(1)])).toBe(lines('X!', 'old', 'y'));
    // No context left, or the changed line itself differs: never by the added line alone.
    expect(reverted(lines('X!', 'new', 'Y!'), [at(1)])).toBe('error: stale');
    expect(reverted(lines('x', 'newer', 'y'), [at(1)])).toBe('error: stale');
    // A brace like any other is not the brace Claude added.
    const brace = one(
      edit('b', 'p', [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [' f {', '+}', ' g'] }]),
    );
    expect(reverted(lines('h {', '}', 'k'), [brace])).toBe('error: stale');
    // All or none: one stale change and nothing is reverted.
    expect(reverted(afterBoth, [at(1), one(edit('u', 'p', [HUNK_2]))])).toBe('error: stale');
  });

  it('restores lines at the end of a file without joining them to the line before', () => {
    const del = { oldStart: 1, oldLines: 2, newStart: 1, newLines: 1, lines: [' a', '-b'] };
    // The final newline stays as it is: dropped by the user, or still there.
    expect(reverted('a', [one(edit('d', 'p', [del]))])).toBe('a\r\nb');
    expect(reverted('a\n', [one(edit('d', 'p', [del]))])).toBe('a\nb\n');
  });

  it('reverts a change from the tool’s strings only where they occur once', () => {
    const c = one({
      key: 'e',
      name: 'Edit',
      input: { file_path: 'p', old_string: 'let a = 1;', new_string: 'let a = 2;\nlet b = 3;' },
    });
    expect(reverted('x\r\nlet a = 2;\r\nlet b = 3;\r\ny\r\n', [c])).toBe('x\r\nlet a = 1;\r\ny\r\n');
    expect(reverted('let a = 2;\nlet b = 3;\nlet a = 2;\nlet b = 3;\n', [c])).toBe('error: stale');
    expect(revertChange(splitLines('x'), one({ key: 'n', name: 'NotebookEdit', input: {} }))).toBe(
      'notRevertable',
    );
  });

  it('places the changes still in the text for the editor’s marks', () => {
    const lines = splitLines(afterBoth).text;
    const placed = placeChanges(lines, [
      one(edit('t', 'p', [HUNK_1])),
      one(edit('u', 'p', [HUNK_2])),
      one(edit('s', 'p', [{ ...HUNK_1, lines: [' zz', '-q', '+r'] }])),
    ]);
    expect(placed).toEqual([
      { id: 't#0', from: 2, to: 3, added: [2], removed: [{ before: 2, lines: ['a line 3'] }] },
      { id: 'u#0', from: 11, to: 12, added: [11], removed: [] },
    ]);
    const del = { oldStart: 1, oldLines: 3, newStart: 1, newLines: 2, lines: [' a', '-b', ' c'] };
    expect(placeChanges(['a', 'c'], [one(edit('d', 'p', [del]))])).toEqual([
      { id: 'd#0', from: 1, to: 1, added: [], removed: [{ before: 1, lines: ['b'] }] },
    ]);
  });

  it('round-trips lines and their breaks, and compares a created file’s text', () => {
    for (const s of ['', 'a', 'a\n', 'a\r\nb\rc\n', '\n\n']) expect(joinLines(splitLines(s))).toBe(s);
    const created = one({
      key: 'w',
      name: 'Write',
      input: { file_path: 'p', content: 'a\nb\n' },
      result: {
        structured: { v: 1, kind: 'write', tool: 'Write', type: 'create', filePath: 'p', patch: [] },
      },
    });
    expect(sameCreated('a\r\nb\r\n', created)).toBe(true);
    expect(sameCreated('a\nb\nc\n', created)).toBe(false);
  });
});
