import { describe, expect, it } from 'vitest';
import { extend, pickedOf, severalOf, toggle } from './picks';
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
});
