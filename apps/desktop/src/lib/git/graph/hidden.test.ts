import { describe, expect, it } from 'vitest';
import { hiddenView } from './hidden';

// main (HEAD m4) merged a branch f2 > f1 that left it at m1; a stash on m3.
const COMMITS = [
  { id: 'm4', parents: ['m3', 'f2'] },
  { id: 's', parents: ['m3'], stash: {}, dashed: true },
  { id: 'm3', parents: ['m2'] },
  { id: 'f2', parents: ['f1'] },
  { id: 'm2', parents: ['m1'] },
  { id: 'f1', parents: ['m1'] },
  { id: 'm1', parents: ['m0'] },
  { id: 'm0', parents: [] },
];

const keeping =
  (...ids: string[]) =>
  (i: number) =>
    ids.includes(COMMITS[i]?.id ?? '');

describe('the graph under Only matches', () => {
  it('keeps the kept commits, each run of the others one row of which they are, the stashes uncounted', () => {
    const view = hiddenView(COMMITS, keeping('m4', 'f2', 'm1'), 'm4');
    expect(view.rows).toEqual([
      { kind: 'commit', index: 0 },
      { kind: 'gap', count: 1, from: 1, to: 3 },
      { kind: 'commit', index: 3 },
      { kind: 'gap', count: 2, from: 4, to: 6 },
      { kind: 'commit', index: 6 },
    ]);
    expect([...view.index]).toEqual([
      ['m4', 0],
      ['f2', 2],
      ['m1', 4],
    ]);
    expect([view.after, view.kept, view.cells.length]).toEqual([1, 3, 5]);
  });

  it('draws a line through hidden commits dashed, a run passed by the lines that cross it', () => {
    const view = hiddenView(COMMITS, keeping('m4', 'f2', 'm1'), 'm4');
    const outs = (row: number) =>
      (view.cells[row]?.pieces ?? []).filter((p) => p.kind === 'out').map((p) => Boolean(p.dashed));
    // m4: to m1 through m3 and m2 (hidden), to f2 straight.
    expect(outs(0)).toEqual([true, false]);
    expect(outs(2)).toEqual([true]);
    const gap = view.cells[1]?.pieces ?? [];
    expect(gap.every((p) => p.kind === 'through')).toBe(true);
    expect(gap.map((p) => p.from)).toEqual([0, 1]);
  });

  it('lays out without HEAD where HEAD is hidden, and keeps a parent not read yet', () => {
    const view = hiddenView([{ id: 'a', parents: ['gone'] }], () => true, 'h');
    expect(view.cells[0]).toMatchObject({ lane: 0 });
    expect(view.cells[0]?.pieces.map((p) => [p.kind, Boolean(p.dashed)])).toEqual([['out', false]]);
    expect(hiddenView(COMMITS, () => false, 'm4')).toMatchObject({ rows: [], after: 7, kept: 0 });
  });

  it('draws the line of the uncommitted changes to HEAD where HEAD is kept', () => {
    const work = (view: ReturnType<typeof hiddenView>) => view.cells[0]?.pieces.some((p) => p.work) ?? false;
    const kept = hiddenView(COMMITS, keeping('m4', 'm1'), 'm4', true);
    expect([kept.work, work(kept)]).toEqual([true, true]);
    const gone = hiddenView(COMMITS, keeping('f2', 'm1'), 'm4', true);
    expect([gone.work, work(gone)]).toEqual([false, false]);
    expect(hiddenView(COMMITS, keeping('m4'), 'm4').work).toBe(false);
  });
});
