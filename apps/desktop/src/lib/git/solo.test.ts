import { describe, expect, it } from 'vitest';
import type { LocalRef, Tip } from './api';
import {
  focusedIn,
  focusKeyOf,
  focusNameOf,
  hideOf,
  hideToggled,
  keptOf,
  leftOutOf,
  scopeOf,
  soloOf,
  soloToggled,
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
  const index = new Map(COMMITS.map((c, i) => [c.id, i]));
  return { commits: COMMITS, indexOf: (id) => index.get(id) ?? -1 };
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

  it('toggles a row in and out of Solo and Hide, one set giving way to the other', () => {
    const one = soloToggled(null, 'local fix');
    expect(one).toEqual({ mode: 'solo', names: ['local fix'] });
    const two = soloToggled(one, 'local main');
    expect(two).toEqual({ mode: 'solo', names: ['local fix', 'local main'] });
    expect(soloToggled(two, 'local fix')).toEqual({ mode: 'solo', names: ['local main'] });
    expect(soloToggled(one, 'local fix')).toBeNull();
    // Hide drops the Solo and starts its own set; Solo drops the hidden ones.
    const hidden = hideToggled(two, 'local main');
    expect(hidden).toEqual({ mode: 'hide', names: ['local main'] });
    expect(hideToggled(hidden, 'remote origin/fix')).toEqual({
      mode: 'hide',
      names: ['local main', 'remote origin/fix'],
    });
    expect(hideToggled(hidden, 'local main')).toBeNull();
    expect(soloToggled(hidden, 'local fix')).toEqual({ mode: 'solo', names: ['local fix'] });
  });

  it('counts the rows of a group a focus names, and names them as their branches are called', () => {
    const rows = [
      { kind: 'local', key: 'local fix' },
      { kind: 'remote', key: 'remote origin/fix' },
      { kind: 'worktree', key: 'worktree C:/w', worktree: { branch: 'main' } },
      { kind: 'tag', key: 'tag v1' },
    ];
    expect(focusedIn(rows, null)).toBe(0);
    expect(focusedIn(rows, { mode: 'hide', names: ['local fix', 'local main'] })).toBe(2);
    expect(focusNameOf('local fix')).toBe('fix');
    expect(focusNameOf('remote origin/fix')).toBe('origin/fix');
  });

  it('takes a local branch with its upstream where that stands elsewhere', () => {
    expect(tipsOf(['local fix'], TIPS, LOCALS).get('local fix')).toEqual(['f2', 'f1']);
    // A branch that is gone is not in it.
    expect(tipsOf(['local gone'], TIPS, LOCALS).size).toBe(0);
  });

  it('leaves out in Solo what the branch does not reach', () => {
    const out = leftOutOf({ mode: 'solo', names: ['local fix'] }, rows(), TIPS, LOCALS, 'm3');
    // The stash goes with the commit it was made on.
    expect([...(out?.rows ?? [])].sort()).toEqual(['m2', 'm3', 's']);
    // The changes are HEAD's, which is not in it.
    expect(out?.work).toBe(true);
  });

  it("keeps HEAD's changes where HEAD's branch is in Solo", () => {
    const out = leftOutOf({ mode: 'solo', names: ['local main'] }, rows(), TIPS, LOCALS, 'm3');
    expect(out?.work).toBe(false);
    expect([...(out?.rows ?? [])].sort()).toEqual(['f1', 'f2']);
  });

  it('leaves out in Hide only what the hidden branches alone reach', () => {
    const out = leftOutOf({ mode: 'hide', names: ['local fix'] }, rows(), TIPS, LOCALS, 'm3');
    expect([...(out?.rows ?? [])].sort()).toEqual(['f1', 'f2']);
    expect(out?.work).toBe(false);
  });

  it('leaves out nothing where none of the branches is there any more', () => {
    expect(leftOutOf({ mode: 'solo', names: ['local gone'] }, rows(), TIPS, LOCALS, 'm3')).toBeNull();
    expect(leftOutOf(null, rows(), TIPS, LOCALS, 'm3')).toBeNull();
  });

  it('keeps what a focus keeps, the changes with HEAD', () => {
    const out = leftOutOf({ mode: 'solo', names: ['local fix'] }, rows(), TIPS, LOCALS, 'm3');
    const kept = keptOf(null, out);
    expect(COMMITS.filter((c) => kept?.has(c)).map((c) => c.id)).toEqual(['f2', 'f1', 'm1', 'm0']);
    expect(kept?.work).toBe(false);
    const main = keptOf(null, leftOutOf({ mode: 'solo', names: ['local main'] }, rows(), TIPS, LOCALS, 'm3'));
    expect(main?.has({ id: 's', stash: {} })).toBe(true);
    expect(main?.work).toBe(true);
    expect(keptOf(null, null)).toBeNull();
  });

  it('keeps the commits its conditions keep that the focus does, a stash between them, never the changes', () => {
    const lit = new Set(['m3', 'f2', 'f1', 's']);
    const alone = keptOf(lit, null, rows());
    // The stash: f2 above it is kept, m2 below it is not; git's word on the stash counts for nothing.
    expect(COMMITS.filter((c) => alone?.has(c)).map((c) => c.id)).toEqual(['m3', 'f2', 'f1']);
    expect(alone?.work).toBe(false);
    // Between two kept commits it is kept too: a period has no hole where a stash stands.
    const period = keptOf(new Set(['m3', 'f2', 'm2']), null, rows());
    expect(COMMITS.filter((c) => period?.has(c)).map((c) => c.id)).toEqual(['m3', 'f2', 's', 'm2']);
    // Its own commit kept, the one above it not: what is kept starts below it.
    const below = keptOf(new Set(['m2', 'm1']), null, rows());
    expect(below?.has({ id: 's', stash: {} })).toBe(false);
    const out = leftOutOf({ mode: 'solo', names: ['local fix'] }, rows(), TIPS, LOCALS, 'm3');
    const both = keptOf(lit, out, rows());
    expect(COMMITS.filter((c) => both?.has(c)).map((c) => c.id)).toEqual(['f2', 'f1']);
    // Solo leaves out what is above and below it: not kept whatever the conditions keep.
    expect(keptOf(new Set(['m3', 'f2', 'm2']), out, rows())?.has({ id: 's', stash: {} })).toBe(false);
    // Conditions that keep nothing: nothing kept, not no filter.
    expect(keptOf(new Set(), null)?.has({ id: 'm3' })).toBe(false);
  });

  it('has Find start where the focus says', () => {
    expect(scopeOf(null, TIPS, LOCALS, 'm3').sort()).toEqual(['f1', 'f2', 'm3']);
    expect(scopeOf({ mode: 'solo', names: ['local fix'] }, TIPS, LOCALS, 'm3').sort()).toEqual(['f1', 'f2']);
    expect(scopeOf({ mode: 'hide', names: ['local fix'] }, TIPS, LOCALS, 'm3')).toEqual(['m3']);
    // A focus none of whose branches is there: every name.
    expect(scopeOf({ mode: 'solo', names: ['local gone'] }, TIPS, LOCALS, 'm3')).toHaveLength(3);
  });
});
