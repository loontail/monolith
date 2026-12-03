import { describe, expect, it, vi } from 'vitest';
import { createLayout, type CellRow } from './layout';
import { tonesOf, type Tone } from './tones';

/** The rows of a history laid out as the graph lays them, newest first. */
function laid(commits: readonly { id: string; parents: string[] }[]): CellRow[] {
  return createLayout(null, false).push(commits);
}

/** Each row's pieces with their tones, `<kind> <from>-<to> <tone>`. */
function toned(cells: readonly CellRow[], kept: readonly string[], ids: readonly string[], open = false) {
  const tones = tonesOf(
    cells.length,
    (r) => cells[r],
    (r) => kept.includes(ids[r] ?? ''),
    open,
  );
  return cells.map((cell, r) =>
    cell.pieces.map((p, i) => `${p.kind} ${p.from}-${p.to} ${tones.at(r)[i] satisfies Tone | undefined}`),
  );
}

// main: m4 → m3 → m2 → m1; a branch b2 → b1 that left main at m1 and stands beside it.
const BRANCH = [
  { id: 'm4', parents: ['m3'] },
  { id: 'b2', parents: ['b1'] },
  { id: 'm3', parents: ['m2'] },
  { id: 'b1', parents: ['m1'] },
  { id: 'm2', parents: ['m1'] },
  { id: 'm1', parents: [] },
];
const IDS = BRANCH.map((c) => c.id);

describe("the tones of the graph's lines under Find", () => {
  it('keeps every line in its colour where every row is kept', () => {
    const cells = laid(BRANCH);
    expect(
      toned(cells, IDS, IDS)
        .flat()
        .every((p) => p.endsWith(' on')),
    ).toBe(true);
  });

  it("keeps a branch's line whole past the rows of others, the others' grey past its rows", () => {
    const cells = laid(BRANCH);
    // Solo of the branch: it and what it reaches.
    expect(toned(cells, ['b2', 'b1', 'm1'], IDS, true)).toEqual([
      // m4, not kept: its line down is grey, and stays grey past b2 (kept), into m3.
      ['out 0-0 off'],
      // b2: main's line passes it grey; its own goes on down in its colour.
      ['through 0-0 off', 'out 1-1 on'],
      // m3: its lines grey, the branch's line passes it whole.
      ['into 0-0 off', 'through 1-1 on', 'out 0-0 off'],
      ['through 0-0 off', 'into 1-1 on', 'out 1-1 on'],
      // m2, not kept, right above m1, which is: its line turns into its colour on the way down.
      ['into 0-0 off', 'through 1-1 on', 'out 0-0 rise'],
      ['into 0-0 on', 'into 1-0 on'],
    ]);
  });

  it('turns a line grey over the first row it leaves the kept rows by, and back over the last before them', () => {
    // One line: c6 → … → c1; Find keeps c4 and c3 (a period).
    const line = ['c6', 'c5', 'c4', 'c3', 'c2', 'c1'].map((id, i, all) => ({
      id,
      parents: all[i + 1] ? [all[i + 1] as string] : [],
    }));
    const ids = line.map((c) => c.id);
    expect(toned(laid(line), ['c4', 'c3'], ids)).toEqual([
      ['out 0-0 off'],
      // Into the period: grey from c5's node, its colour where it reaches c4.
      ['into 0-0 off', 'out 0-0 rise'],
      ['into 0-0 on', 'out 0-0 on'],
      ['into 0-0 on', 'out 0-0 on'],
      // Out of it: its colour from c3, grey by c2's node.
      ['into 0-0 fade', 'out 0-0 off'],
      ['into 0-0 off'],
    ]);
  });

  it('greys a line past the rows of the period that comes from above it and goes on below it', () => {
    // m3 → m1 beside a period of b2, b1 on a branch that ends in m1 too; Find keeps b2 and b1 only.
    const commits = [
      { id: 'm3', parents: ['m1'] },
      { id: 'b2', parents: ['b1'] },
      { id: 'b1', parents: ['m1'] },
      { id: 'm1', parents: [] },
    ];
    const ids = commits.map((c) => c.id);
    const rows = toned(laid(commits), ['b2', 'b1'], ids);
    // m3's line to m1, kept at neither end: grey past b2 and b1, kept as they are.
    expect(rows[1]).toEqual(['through 0-0 off', 'out 1-1 on']);
    expect(rows[2]).toEqual(['through 0-0 off', 'into 1-1 on', 'out 1-1 on']);
    // b1's line to m1 (not kept) turns grey over m1's row.
    expect(rows[3]).toEqual(['into 0-0 off', 'into 1-0 fade']);
  });

  it('keeps a line in its colour to a parent not read yet where a kept commit reaches it (Solo), else not', () => {
    // b's parent z is not read yet; y stands beside its line, a commit of its own, not kept.
    const line = [
      { id: 'b', parents: ['z'] },
      { id: 'y', parents: [] },
    ];
    const cells = laid(line);
    const ids = line.map((c) => c.id);
    expect(toned(cells, ['b'], ids, true)[1]).toEqual(['through 0-0 on']);
    // Find's conditions: z may be any commit; the line turns grey once out of the kept rows.
    expect(toned(cells, ['b'], ids, false)[1]).toEqual(['through 0-0 fade']);
  });

  it('reads each row once, however long the history: it runs again for every chunk that comes', () => {
    const cells = laid(BRANCH);
    const [cell, kept] = [vi.fn((r: number) => cells[r]), vi.fn((r: number) => r % 2 === 0)];
    const tones = tonesOf(cells.length, cell, kept);
    for (let r = 0; r < cells.length; r++) tones.at(r);
    expect([cell.mock.calls.length, kept.mock.calls.length]).toEqual([cells.length, cells.length]);
  });

  it('turns the line a commit it does not keep joins into a kept one into its colour where it joins', () => {
    // x, not kept, merges p in; p's line comes from k, which is kept, as is p.
    const commits = [
      { id: 'k', parents: ['p'] },
      { id: 'x', parents: ['q', 'p'] },
      { id: 'p', parents: [] },
      { id: 'q', parents: [] },
    ];
    const ids = commits.map((c) => c.id);
    const rows = toned(laid(commits), ['k', 'p'], ids);
    expect(rows[1]).toEqual(['through 0-0 on', 'out 1-1 off', 'out 1-0 rise']);
  });
});
