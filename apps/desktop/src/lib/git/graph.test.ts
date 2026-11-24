import { describe, expect, it } from 'vitest';
import { intoPath, layoutGraph, outPath, withWorkingRow, WORKING_ID, type GraphCommit } from './graph';

const c = (id: string, ...parents: string[]): GraphCommit => ({ id, parents });

describe('layoutGraph (W4-04)', () => {
  it('keeps a straight history in one lane', () => {
    const { rows, width } = layoutGraph([c('c', 'b'), c('b', 'a'), c('a')]);
    expect(width).toBe(1);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(rows[0]?.into).toEqual([]);
    expect(rows[0]?.out).toEqual([{ lane: 0, color: 0 }]);
    expect(rows[1]?.into).toEqual([{ lane: 0, color: 0 }]);
    expect(rows[2]?.out, 'a root commit ends its line').toEqual([]);
  });

  it('opens a lane for a branch and merges it back at the merge commit', () => {
    // m merges f into main: m -> [b, f]; f -> b; b -> a.
    const { rows, width } = layoutGraph([c('m', 'b', 'f'), c('f', 'b'), c('b', 'a'), c('a')]);
    expect(width).toBe(2);
    const [m, f, b] = rows;
    expect(m?.lane).toBe(0);
    expect(m?.out.map((e) => e.lane)).toEqual([0, 1]);
    expect(f?.lane).toBe(1);
    expect(f?.through.map((e) => e.lane)).toEqual([0]);
    // Both lines wait for b: they meet in its row, and lane 1 is free again.
    expect(b?.into.map((e) => e.lane)).toEqual([0, 1]);
    expect(b?.lane).toBe(0);
    expect(rows[3]?.width).toBe(1);
  });

  it('gives each tip its own colour and keeps it down its first-parent line', () => {
    // Two branch tips over a shared base.
    const { rows } = layoutGraph([c('x', 'base'), c('y', 'base'), c('base')]);
    expect(rows[0]?.color).not.toBe(rows[1]?.color);
    expect(rows[1]?.lane).toBe(1);
    expect(rows[2]?.into.map((e) => [e.lane, e.color])).toEqual([
      [0, rows[0]?.color],
      [1, rows[1]?.color],
    ]);
  });

  it('reuses a freed lane for the next new line', () => {
    const { rows } = layoutGraph([
      c('a2', 'a1'),
      c('b1', 'root2'),
      c('a1', 'root1'),
      c('root2'),
      c('n', 'root1'),
      c('root1'),
    ]);
    expect(rows[1]?.lane).toBe(1);
    // root2 ended lane 1; the tip n takes it again.
    expect(rows[4]?.lane).toBe(1);
  });

  it('lays out 10k commits with merges every 50 quickly', () => {
    const commits: GraphCommit[] = [];
    for (let i = 10_000; i > 0; i--) {
      const parents = i % 50 === 0 ? [`c${i - 1}`, `s${i}`] : i > 1 ? [`c${i - 1}`] : [];
      commits.push(c(`c${i}`, ...parents));
      if (i % 50 === 0) commits.push(c(`s${i}`, `c${i - 1}`));
    }
    const started = performance.now();
    const { rows, width } = layoutGraph(commits);
    const ms = performance.now() - started;
    expect(rows).toHaveLength(commits.length);
    expect(width).toBe(2);
    expect(ms).toBeLessThan(200);
  });

  it('puts the uncommitted changes first, on the line into HEAD', () => {
    const commits = [c('other', 'h'), c('h', 'a'), c('a')];
    const all = withWorkingRow(commits, 'h', true);
    expect(all[0]?.id).toBe(WORKING_ID);
    const { rows } = layoutGraph(all);
    expect(rows[0]?.lane).toBe(0);
    expect(rows[2]?.lane, 'HEAD stays on the working line').toBe(0);
    expect(withWorkingRow(commits, 'h', false)).toBe(commits);
  });

  it('draws straight pieces inside a lane and curves between lanes', () => {
    expect(intoPath(0, 0, 24)).toBe('M10 0V12');
    expect(outPath(1, 1, 24)).toBe('M22 12V24');
    expect(intoPath(1, 0, 24)).toMatch(/^M22 0C/);
  });
});
