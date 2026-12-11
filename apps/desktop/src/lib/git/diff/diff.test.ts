import { describe, expect, it } from 'vitest';
import { isHidden } from '@monolith/design-system/visibleText';
import type { DiffLine, FileDiff } from '../api';
import { fileDiff } from '../fake';
import { blocksOf, columnsOf, foldRuns, linesOf, rowsOf, widthOf, type Row } from './rows';
import { blockAt, carry, carryBlock, editLine, linesOfBlock, nextBlock, picksOf, rangeOf } from './selection';

const line = (kind: DiffLine['kind'], old: number | null, now: number | null, text = ''): DiffLine => ({
  kind,
  old,
  new: now,
  text,
  noNewline: false,
});

/** The drawn change of session.rs (`gitd`, `chd`): two lines went, four came. */
const DRAWN: DiffLine[] = [
  line('context', 88, 88, 'pub fn resize(&self, cols: u16, rows: u16) {'),
  line('del', 89, null, '    self.pty.resize(cols, rows);'),
  line('add', null, 89, '    let (cols, rows) = size_for(cols, rows);'),
  line('add', null, 90, '    self.last_size.store(pack(cols, rows));'),
  line('add', null, 91, '    self.pty.resize(cols, rows);'),
  line('context', 90, 92, '}'),
  line('context', 91, 93, ''),
  line('context', 92, 94, 'pub fn replay(&self) -> Replay {'),
  line('del', 93, null, '    Replay::new(&self.ring)'),
  line('add', null, 95, '    Replay::sized(&self.ring, self.last_size.load())'),
  line('context', 94, 96, '}'),
];

const drawn = (over: Partial<FileDiff> = {}) =>
  fileDiff({
    path: 'crates/runtime/src/session.rs',
    what: 'text',
    hunks: [{ oldStart: 88, newStart: 88, section: '', lines: DRAWN }],
    ...over,
  });

/** A whole file of `n` lines with one line changed at `at` (1-based). */
function whole(n: number, at: number): FileDiff {
  const lines: DiffLine[] = [];
  for (let i = 1; i <= n; i++) {
    if (i === at) {
      lines.push(line('del', i, null, `old ${i}`), line('add', null, i, `new ${i}`));
    } else lines.push(line('context', i, i, `line ${i}`));
  }
  return fileDiff({ what: 'text', hunks: [{ oldStart: 1, newStart: 1, section: '', lines }] });
}

const kinds = (rows: Row[]) =>
  rows.map((r) =>
    r.kind === 'line'
      ? `${r.line.kind[0]}${r.line.old ?? ''}:${r.line.new ?? ''}`
      : r.kind === 'pair'
        ? `${r.left ? (r.left.old ?? '') : '_'}|${r.right ? (r.right.new ?? '') : '_'}`
        : r.kind === 'fold'
          ? `fold ${r.count}${r.open ? ' open' : ''}${r.openable ? '' : ' gap'}`
          : `note ${r.note}`,
  );

describe('the rows of a diff (2.4, 2.7)', () => {
  it('numbers the runs of changes', () => {
    const lines = linesOf(drawn());
    expect(lines.map((l) => l.block)).toEqual([-1, 0, 0, 0, 0, -1, -1, -1, 1, 1, -1]);
    expect(blocksOf(lines)).toEqual([
      { id: 0, from: 1, to: 4 },
      { id: 1, from: 8, to: 9 },
    ]);
  });

  it('shows the drawn eleven rows as they are, unified', () => {
    const diff = drawn();
    const rows = rowsOf(diff, linesOf(diff), { layout: 'unified', open: new Set(), whole: false });
    expect(kinds(rows)).toEqual([
      'c88:88',
      'd89:',
      'a:89',
      'a:90',
      'a:91',
      'c90:92',
      'c91:93',
      'c92:94',
      'd93:',
      'a:95',
      'c94:96',
    ]);
  });

  it('puts a removed run beside the added run in Split, blanks where one is shorter', () => {
    const diff = drawn();
    const rows = rowsOf(diff, linesOf(diff), { layout: 'split', open: new Set(), whole: false });
    expect(kinds(rows)).toEqual([
      '88|88',
      '89|89',
      '_|90',
      '_|91',
      '90|92',
      '91|93',
      '92|94',
      '93|95',
      '94|96',
    ]);
  });

  it('folds long runs of unchanged lines, keeping three around a change, and opens them', () => {
    const diff = whole(40, 20);
    const lines = linesOf(diff);
    expect(foldRuns(lines, diff)).toEqual([
      { id: 1, from: 0, to: 15 },
      { id: 24, from: 24, to: 40 },
    ]);
    const shut = rowsOf(diff, lines, { layout: 'unified', open: new Set(), whole: true });
    expect(kinds(shut)).toEqual([
      'fold 16',
      'c17:17',
      'c18:18',
      'c19:19',
      'd20:',
      'a:20',
      'c21:21',
      'c22:22',
      'c23:23',
      'fold 17',
    ]);
    const open = rowsOf(diff, lines, { layout: 'unified', open: new Set([24]), whole: true });
    expect(open.at(-18)).toEqual({ kind: 'fold', id: 24, count: 17, open: true, openable: true });
    expect(open).toHaveLength(shut.length + 17);
  });

  it('does not fold one line, and does not fold a diff read with three lines only', () => {
    const diff = whole(9, 5);
    const lines = linesOf(diff);
    expect(foldRuns(lines, diff)).toEqual([]);
    const big = whole(40, 20);
    expect(
      rowsOf(big, linesOf(big), { layout: 'unified', open: new Set(), whole: false }).some(
        (r) => r.kind === 'fold',
      ),
    ).toBe(false);
  });

  it('puts a band that cannot open between two pieces read apart', () => {
    const diff = fileDiff({
      what: 'text',
      hunks: [
        { oldStart: 1, newStart: 1, section: '', lines: [line('del', 1, null, 'a'), line('context', 2, 1)] },
        { oldStart: 30, newStart: 29, section: '', lines: [line('context', 30, 29), line('add', null, 30)] },
      ],
    });
    const rows = rowsOf(diff, linesOf(diff), { layout: 'unified', open: new Set(), whole: false });
    expect(kinds(rows)).toEqual(['d1:', 'c2:1', 'fold 27 gap', 'c30:29', 'a:30']);
  });

  it('says a rename, a mode and a cut', () => {
    const diff = drawn({ from: 'old.rs', oldMode: '100644', newMode: '100755', truncated: true });
    const rows = rowsOf(diff, linesOf(diff), { layout: 'unified', open: new Set(), whole: false });
    expect(kinds(rows).slice(0, 2)).toEqual(['note renamed', 'note mode']);
    expect(kinds(rows).at(-1)).toBe('note truncated');
  });

  it('measures the widest line with tabs, wide letters and hidden characters', () => {
    expect(columnsOf('\tab', isHidden)).toBe(10);
    expect(columnsOf('日本', isHidden)).toBe(4);
    expect(columnsOf('a‮b', isHidden)).toBe(13);
    expect(widthOf(linesOf(drawn()), isHidden)).toBe(52);
  });
});

describe('the lines a click means (2.4, 6.8)', () => {
  const lines = linesOf(drawn());
  const blocks = blocksOf(lines);

  it('picks the changed lines of a range, by their own side', () => {
    expect(rangeOf(lines, 9, 0)).toEqual([1, 2, 3, 4, 8, 9]);
    expect(picksOf(lines, rangeOf(lines, 0, 10))).toEqual({ old: [89, 93], new: [89, 90, 91, 95] });
    expect(picksOf(lines, linesOfBlock(blocks[1] ?? { id: 0, from: 0, to: -1 }))).toEqual({
      old: [93],
      new: [95],
    });
  });

  it('goes from block to block and stops at the ends', () => {
    expect(nextBlock(blocks, null, 1)?.id).toBe(0);
    expect(nextBlock(blocks, 0, 1)?.id).toBe(1);
    expect(nextBlock(blocks, 1, 1)).toBeNull();
    expect(nextBlock(blocks, null, -1)?.id).toBe(1);
    expect(blockAt(blocks, lines, 3)?.id).toBe(0);
    expect(blockAt(blocks, lines, 5)).toBeNull();
  });

  it('keeps the picked lines and the current block when the diff is read again', () => {
    // The first block was staged: what is left is the second, two lines higher.
    const after = linesOf(
      fileDiff({
        what: 'text',
        hunks: [
          {
            oldStart: 90,
            newStart: 92,
            section: '',
            lines: [
              line('context', 92, 94),
              line('del', 93, null),
              line('add', null, 95),
              line('context', 94, 96),
            ],
          },
        ],
      }),
    );
    expect(carry(lines, after, [8, 9, 2])).toEqual([1, 2]);
    expect(carryBlock({ lines, blocks }, { lines: after, blocks: blocksOf(after) }, 1)).toBe(0);
    expect(carryBlock({ lines, blocks }, { lines: after, blocks: blocksOf(after) }, 0)).toBe(0);
    expect(carryBlock({ lines, blocks }, { lines: [], blocks: [] }, 0)).toBeNull();
  });

  it('opens Edit at the line as the file is now', () => {
    expect(editLine(lines, 2)).toBe(89);
    expect(editLine(lines, 1)).toBe(89);
    expect(editLine(lines, 8)).toBe(95);
  });
});
