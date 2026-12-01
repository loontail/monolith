import { describe, expect, it } from 'vitest';
import type { LocalRef, Tip } from './api';
import { createLayout } from './graph/layout';
import {
  dimmedOf,
  faintOf,
  focusKeyOf,
  hideOf,
  scopeOf,
  soloOf,
  tipsOf,
  withoutOf,
  type FocusRows,
} from './solo';

// main (HEAD) and a branch `fix` that left it at m1; a stash on m2.
const COMMITS = [
  { id: 'm3', parents: ['m2'] },
  { id: 'f2', parents: ['f1'] },
  { id: 's', parents: ['m2'], stash: {}, dashed: true },
  { id: 'm2', parents: ['m1'] },
  { id: 'f1', parents: ['m1'] },
  { id: 'm1', parents: ['m0'] },
  { id: 'm0', parents: [] },
];

const tip = (oid: string, kind: Tip['kind'], name: string): Tip => ({
  oid,
  kind,
  name,
  full: kind === 'remote' ? `refs/remotes/${name}` : `refs/heads/${name}`,
});
const TIPS = [tip('m3', 'head', 'main'), tip('f2', 'local', 'fix'), tip('f1', 'remote', 'origin/fix')];
const local = (name: string, upstream: string | null): LocalRef =>
  ({ name, upstream, gone: false }) as unknown as LocalRef;
const LOCALS = [local('main', null), local('fix', 'origin/fix')];

function rows(): FocusRows {
  const cells = createLayout('m3').push(COMMITS);
  const index = new Map(COMMITS.map((c, i) => [c.id, i]));
  return { commits: COMMITS, cells, indexOf: (id) => index.get(id) ?? -1 };
}

describe('Solo and Hide of branches', () => {
  it('names a branch by its row, a worktree by its branch', () => {
    expect(focusKeyOf({ kind: 'local', key: 'local fix' })).toBe('local fix');
    expect(focusKeyOf({ kind: 'remote', key: 'remote origin/fix' })).toBe('remote origin/fix');
    expect(focusKeyOf({ kind: 'worktree', key: 'worktree C:/w', worktree: { branch: 'fix' } })).toBe(
      'local fix',
    );
    expect(focusKeyOf({ kind: 'tag', key: 'tag v1' })).toBeNull();
  });

  it('adds to Solo, starts it anew, hides, and ends with the last name', () => {
    const one = soloOf(null, 'local fix', false);
    expect(one).toEqual({ mode: 'solo', names: ['local fix'] });
    expect(soloOf(one, 'local main', true).names).toEqual(['local fix', 'local main']);
    expect(soloOf(one, 'local main', false).names).toEqual(['local main']);
    expect(hideOf(one, 'local main')).toEqual({ mode: 'hide', names: ['local main'] });
    expect(withoutOf(one, 'local fix')).toBeNull();
  });

  it('takes a local branch with its upstream where that stands elsewhere', () => {
    expect(tipsOf(['local fix'], TIPS, LOCALS).get('local fix')).toEqual(['f2', 'f1']);
    // A branch that is gone is not in it.
    expect(tipsOf(['local gone'], TIPS, LOCALS).size).toBe(0);
  });

  it('dims in Solo what the branch does not reach, and the lines from it', () => {
    const graph = rows();
    const dim = dimmedOf({ mode: 'solo', names: ['local fix'] }, graph, TIPS, LOCALS, 'm3');
    expect([...(dim?.rows ?? [])].sort()).toEqual(['m2', 'm3', 's']);
    // The changes are HEAD's, which is not in it.
    expect(dim?.work).toBe(true);
    // m1: main's line comes from m2 (faint), the branch's from f1 (lit); its own line on is lit.
    const m1 = graph.cells[5]?.pieces ?? [];
    const faint = m1.map((p) => `${p.kind} ${p.from}>${p.to} ${dim?.pieces.has(p) ? 'faint' : 'lit'}`);
    expect(faint).toEqual(['into 0>0 faint', 'into 1>0 lit', 'out 0>0 lit']);
  });

  it("keeps HEAD's changes lit where HEAD's branch is in Solo", () => {
    const dim = dimmedOf({ mode: 'solo', names: ['local main'] }, rows(), TIPS, LOCALS, 'm3');
    expect(dim?.work).toBe(false);
    expect([...(dim?.rows ?? [])].sort()).toEqual(['f1', 'f2']);
  });

  it('dims in Hide only what the hidden branches alone reach', () => {
    const dim = dimmedOf({ mode: 'hide', names: ['local fix'] }, rows(), TIPS, LOCALS, 'm3');
    expect([...(dim?.rows ?? [])].sort()).toEqual(['f1', 'f2']);
    expect(dim?.work).toBe(false);
  });

  it('dims nothing where none of the branches is there any more', () => {
    expect(dimmedOf({ mode: 'solo', names: ['local gone'] }, rows(), TIPS, LOCALS, 'm3')).toBeNull();
    expect(dimmedOf(null, rows(), TIPS, LOCALS, 'm3')).toBeNull();
  });

  it('makes faint for Find the rows it is told of and the lines from them', () => {
    const graph = rows();
    const off = faintOf(graph, (c) => c.id !== 'f1' && c.id !== 'f2', true, 'm3');
    expect([...off.rows].sort()).toEqual(['m0', 'm1', 'm2', 'm3', 's']);
    const m1 = graph.cells[5]?.pieces ?? [];
    expect(m1.map((p) => off.pieces.has(p))).toEqual([true, false, true]);
  });

  it('makes a faint row faint whole where asked, and draws a lit row as ever', () => {
    const graph = rows();
    const off = faintOf(graph, (c) => c.id !== 'f1' && c.id !== 'f2', true, 'm3', true);
    const drawn = (i: number) =>
      (graph.cells[i]?.pieces ?? []).map(
        (p) => `${p.kind} ${p.from}>${p.to} ${off.pieces.has(p) ? 'faint' : 'lit'}`,
      );
    // The stash and m1 are faint: the branch's line from the lit f2 past the stash, and from the lit
    // f1 into m1, are faint there too.
    expect(drawn(2)).toEqual(['through 0>0 faint', 'through 1>1 faint', 'out 2>2 faint']);
    expect(drawn(5)).toEqual(['into 0>0 faint', 'into 1>0 faint', 'out 0>0 faint']);
    // f1 is lit: the branch's line comes into it lit, main's from the faint m2 passes faint.
    expect(drawn(4)).toEqual(['through 0>0 faint', 'into 1>1 lit', 'out 1>1 lit']);
  });

  it('has Find start where the focus says', () => {
    expect(scopeOf(null, TIPS, LOCALS, 'm3').sort()).toEqual(['f1', 'f2', 'm3']);
    expect(scopeOf({ mode: 'solo', names: ['local fix'] }, TIPS, LOCALS, 'm3').sort()).toEqual(['f1', 'f2']);
    expect(scopeOf({ mode: 'hide', names: ['local fix'] }, TIPS, LOCALS, 'm3')).toEqual(['m3']);
    // A focus none of whose branches is there: every name.
    expect(scopeOf({ mode: 'solo', names: ['local gone'] }, TIPS, LOCALS, 'm3')).toHaveLength(3);
  });
});
