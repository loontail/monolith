import { describe, expect, it } from 'vitest';
import { change } from './fake';
import { branchOf, extend, filesOf, pickedOf, runOf, severalOf, toggle } from './picks';
import type { Selection } from './repo.svelte';

// The graph's order: newest first.
const rows = ['e', 'd', 'c', 'b', 'a'];
const order = (id: string) => rows.indexOf(id);
const between = (a: string, b: string) => {
  const [i, j] = [order(a), order(b)].sort((x, y) => x - y);
  return rows.slice(i, (j ?? 0) + 1);
};
const one = (id: string): Selection => ({ kind: 'commit', id });

describe('several commits', () => {
  it('Ctrl+click takes one in or out, in the order of the graph', () => {
    const two = toggle(one('b'), 'd', order);
    expect(two).toEqual({ kind: 'commits', ids: ['d', 'b'], id: 'd', anchor: 'd' });
    const three = toggle(two, 'e', order);
    expect(pickedOf(three)).toEqual(['e', 'd', 'b']);
    expect(toggle(three, 'd', order)).toEqual({ kind: 'commits', ids: ['e', 'b'], id: 'b', anchor: 'b' });
    expect(toggle(two, 'd', order)).toEqual(one('b'));
    expect(toggle(one('b'), 'b', order)).toEqual({ kind: 'work' });
    // From the uncommitted changes or a stash, it is that commit alone.
    expect(toggle({ kind: 'work' }, 'c', order)).toEqual(one('c'));
    expect(toggle({ kind: 'stash', oid: 's' }, 'c', order)).toEqual(one('c'));
  });

  it('Shift+click and Shift+arrows take the commits from where the selection began', () => {
    const down = extend(one('d'), 'b', between);
    expect(down).toEqual({ kind: 'commits', ids: ['d', 'c', 'b'], id: 'b', anchor: 'd' });
    // From the same place again, the other way.
    expect(extend(down, 'e', between)).toEqual({ kind: 'commits', ids: ['e', 'd'], id: 'e', anchor: 'd' });
    expect(extend(down, 'd', between)).toEqual(one('d'));
    expect(extend({ kind: 'work' }, 'c', between)).toEqual(one('c'));
  });
});

describe('what several commits are to HEAD', () => {
  //   h  (HEAD)
  //   g
  //   f  merge of e and s
  //   e     s (a side branch)
  //   d    /
  //   c --
  const graph = [
    { id: 'h', parents: ['g'] },
    { id: 'g', parents: ['f'] },
    { id: 'f', parents: ['e', 's'] },
    { id: 's', parents: ['c'] },
    { id: 'e', parents: ['d'] },
    { id: 'd', parents: ['c'] },
    { id: 'c', parents: [] },
    { id: 'x', parents: ['c'] },
  ];
  const of = (ids: string[]) => severalOf(graph, 'h', ids);

  it('squashes a run of its own line without a merge', () => {
    expect(of(['h', 'g']).run).toBe(true);
    expect(of(['e', 'd', 'c']).run).toBe(true);
    expect(of(['g', 'e']).run).toBe(false);
    expect(of(['g', 'f']).run).toBe(false);
    expect(of(['f', 'g']).merges).toBe(true);
    // A side branch is in HEAD, but not on its own line.
    expect(of(['s', 'c']).run).toBe(false);
    expect(of(['h']).run).toBe(false);
  });

  it('picks what HEAD has none of and takes back what it has all of', () => {
    expect(of(['s', 'd'])).toMatchObject({ allInHead: true, noneInHead: false });
    expect(of(['x'])).toMatchObject({ allInHead: false, noneInHead: true });
    expect(of(['x', 'd'])).toMatchObject({ allInHead: false, noneInHead: false });
    expect(severalOf(graph, null, ['d'])).toMatchObject({ run: false, noneInHead: true });
  });

  it('are one run of a line from the newest down its first parents, any line, merges and all', () => {
    const run = (ids: string[]) => runOf(graph, ids);
    expect(run(['h', 'g'])).toEqual({ oldest: 'g', newest: 'h' });
    expect(run(['d', 'e', 'f'])).toEqual({ oldest: 'd', newest: 'f' });
    expect(run(['h', 'g', 'f', 'e', 'd', 'c'])).toEqual({ oldest: 'c', newest: 'h' });
    // Not HEAD's line: a side branch down to where it began.
    expect(run(['s', 'c'])).toEqual({ oldest: 'c', newest: 's' });
    // A commit left out, a second parent, two lines, one commit, one the graph has not read.
    for (const apart of [['h', 'f'], ['f', 's'], ['s', 'd'], ['x', 'd', 'c'], ['h'], ['h', 'unknown']])
      expect(run(apart)).toBeNull();
  });

  it('are on the branch whose own line has all of them, its tip nearest', () => {
    const branches = [
      { name: 'main', oid: 'h' },
      { name: 'side', oid: 's' },
      { name: 'old', oid: 'e' },
      { name: 'other', oid: 'x' },
    ];
    expect(branchOf(graph, branches, ['e', 'd'])).toBe('old');
    expect(branchOf(graph, branches, ['g', 'd'])).toBe('main');
    // A side branch merged in is not on main's own line.
    expect(branchOf(graph, branches, ['s'])).toBe('side');
    expect(branchOf(graph, branches, ['s', 'd'])).toBeNull();
    expect(branchOf(graph, branches, ['g', 'd'], 2)).toBeNull();
  });
});

describe('the files of several commits together', () => {
  const file = (path: string, letter: string, added: number | null = 1, from: string | null = null) =>
    change(path, { letter, added, removed: added === null ? null : 0, from });
  const paths = (views: Parameters<typeof filesOf>[0]) =>
    filesOf(views).map((t) => [t.entry.path, t.entry.letter, t.entry.added, t.entry.from, t.commit]);

  it('are what they did to each file all told, its diff the newest one’s', () => {
    expect(
      paths([
        { id: 'a', files: [file('new.rs', 'A', 10), file('lib.rs', 'M', 2), file('gone.rs', 'A', 3)] },
        { id: 'b', files: [file('new.rs', 'M', 4), file('gone.rs', 'D', null), file('lib.rs', 'M', 1)] },
      ]),
    ).toEqual([
      ['lib.rs', 'M', 3, null, 'b'],
      ['new.rs', 'A', 14, null, 'b'],
    ]);
  });

  it('follow a file that moved, from where it first was', () => {
    expect(
      paths([
        { id: 'a', files: [file('a.rs', 'M', 1)] },
        { id: 'b', files: [file('b.rs', 'R', 2, 'a.rs')] },
        { id: 'c', files: [file('c.rs', 'R', 0, 'b.rs'), file('x.rs', 'D', null)] },
        { id: 'd', files: [file('x.rs', 'A', 5)] },
      ]),
    ).toEqual([
      ['c.rs', 'R', 3, 'a.rs', 'c'],
      ['x.rs', 'M', 5, null, 'd'],
    ]);
  });
});
