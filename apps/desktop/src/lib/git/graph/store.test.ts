// The graph's rows with the stashes among them: a stash stands right before the commit it was made
// on, its line to it dashed; pages go on from the commits git gave, not from the rows.

import { describe, expect, it } from 'vitest';
import type { GitApi, GraphChunk, StashRef } from '../api';
import { GraphStore, PAGE } from './store.svelte';

const id = (n: number) => n.toString(16).padStart(40, '0');
/** A line of commits, the newest first: `n` stands on `n + 1`. */
const line = (from: number, count: number, last: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: id(from + i),
    parents: from + i + 1 <= last ? [id(from + i + 1)] : [],
    author: 0,
    at: 1000 - from - i,
    subject: `commit ${from + i}`,
  }));
const stash = (oid: number, base: number, message: string): StashRef => ({
  index: 0,
  oid: id(oid),
  message,
  branch: 'main',
  at: 2000,
  base: id(base),
});

/** A history of `total` commits; every read gives its page in chunks of three. */
function fake(total: number) {
  const asked: { skip: number; limit: number }[] = [];
  let channel: { onmessage: (chunk: GraphChunk) => void } = { onmessage: () => {} };
  const api = {
    gitGraph: async (_repo: string, _tips: string[], skip: number, limit: number) => {
      asked.push({ skip, limit });
      const end = Math.min(total, skip + limit);
      const rows = line(1 + skip, end - skip, total);
      for (let i = 0; i < rows.length; i += 3)
        channel.onmessage({
          authors: i === 0 ? [{ name: 'Sam', email: 's@x.invalid' }] : [],
          rows: rows.slice(i, i + 3),
          ordered: true,
        });
      return { status: 'ok' as const, data: { total: rows.length, more: end < total, ordered: true } };
    },
  } as unknown as GitApi;
  const store = new GraphStore('repo', {
    api,
    channel: () => {
      channel = { onmessage: () => {} };
      return channel as never;
    },
  });
  return { store, asked };
}

describe('the stashes in the graph', () => {
  it('stand right before the commit they were made on, with dashed lines to it', async () => {
    const { store } = fake(6);
    store.changes = true;
    await store.follow([id(1)], id(1), [stash(100, 1, 'on top'), stash(101, 4, 'further down')]);
    const subjects = store.commits.map((c) => c.subject);
    expect(subjects).toEqual([
      'on top',
      'commit 1',
      'commit 2',
      'commit 3',
      'further down',
      'commit 4',
      'commit 5',
      'commit 6',
    ]);
    const top = store.commits[0];
    expect([top?.stash?.oid, top?.parents, top?.dashed]).toEqual([id(100), [id(1)], true]);
    expect(store.indexOf(id(101))).toBe(4);
    // Beside HEAD's lane, its line dashed down into HEAD.
    const [cell, head] = store.cells;
    expect(cell?.lane).toBe(1);
    expect(cell?.pieces.find((p) => p.kind === 'out')).toEqual({
      kind: 'out',
      from: 1,
      to: 1,
      hue: 1,
      dashed: true,
    });
    expect(head?.pieces.find((p) => p.kind === 'into' && p.from === 1)).toEqual({
      kind: 'into',
      from: 1,
      to: 0,
      hue: 1,
      dashed: true,
    });
    // HEAD's line from the uncommitted changes is theirs: it goes when there are none.
    expect(head?.pieces.find((p) => p.from === 0)).toMatchObject({ dashed: true, work: true });
  });

  it('stand straight over HEAD without changes, and step aside when they come, without a read', async () => {
    const { store, asked } = fake(6);
    // Until the status says there are changes, there are none: no lane is kept for their line.
    expect(store.changes).toBe(false);
    await store.follow([id(1)], id(1), [stash(100, 1, 'on top')]);
    const lanes = () => store.cells.slice(0, 2).map((c) => c.lane);
    expect(lanes()).toEqual([0, 0]);
    store.changes = true;
    expect(lanes()).toEqual([1, 0]);
    const version = store.version;
    store.changes = false;
    expect(lanes()).toEqual([0, 0]);
    expect(store.version).toBeGreaterThan(version);
    // Standing over HEAD as a tip does, its line has HEAD's colour.
    expect(store.cells[1]?.hue).toBe(store.cells[0]?.hue);
    store.changes = true;
    expect(lanes()).toEqual([1, 0]);
    expect(asked).toHaveLength(1);
    // Read while there are none: laid out without them.
    store.changes = false;
    await store.follow([id(1)], id(1), [stash(100, 1, 'renamed')]);
    expect(lanes()).toEqual([0, 0]);
  });

  it('read again when they change, and leave the pages to the commits', async () => {
    const { store, asked } = fake(25_000);
    await store.follow([id(1)], id(1), [stash(100, 2, 'one')]);
    expect(store.commits).toHaveLength(20_001);
    await store.follow([id(1)], id(1), [stash(100, 2, 'one')]);
    expect(asked).toHaveLength(1);
    await store.loadMore();
    // The next page starts after the 20 000 commits, not after the 20 001 rows.
    expect(asked[1]?.skip).toBe(20_000);
    expect(store.commits).toHaveLength(25_001);
    // Another stash, or one renamed: the graph is read again.
    await store.follow([id(1)], id(1), [stash(100, 2, 'renamed')]);
    expect(asked).toHaveLength(3);
    expect(store.commits[1]?.subject).toBe('renamed');
    await store.follow([id(1)], id(1), []);
    expect(store.commits.some((c) => c.stash)).toBe(false);
  });

  it('a stash whose commit is not in the graph is not drawn', async () => {
    const { store } = fake(3);
    await store.follow([id(1)], id(1), [
      stash(100, 99, 'elsewhere'),
      { ...stash(101, 1, 'no base'), base: null },
    ]);
    expect(store.commits.map((c) => c.subject)).toEqual(['commit 1', 'commit 2', 'commit 3']);
  });
});

describe('a read of the graph', () => {
  it('is done once the rows its answer counts are here, also those that come after it', async () => {
    // As the webview has it: a chunk of 8 KB or more is fetched once it is told of it, after the
    // answer. Each page's last chunk comes so here, with a new author.
    const total = PAGE + 20;
    const asked: number[] = [];
    let channel: { onmessage: (chunk: GraphChunk) => void } = { onmessage: () => {} };
    const api = {
      gitGraph: async (_repo: string, _tips: string[], skip: number, limit: number) => {
        asked.push(skip);
        const to = channel;
        const end = Math.min(total, skip + limit);
        const rows = line(1 + skip, end - skip, total);
        const last = rows.length - 5;
        to.onmessage({
          authors: [{ name: 'Sam', email: 's@x.invalid' }],
          rows: rows.slice(0, last),
          ordered: true,
        });
        setTimeout(() =>
          to.onmessage({
            authors: [{ name: 'Kim', email: 'k@x.invalid' }],
            rows: rows.slice(last).map((r) => ({ ...r, author: 1 })),
            ordered: true,
          }),
        );
        return { status: 'ok' as const, data: { total: rows.length, more: end < total, ordered: true } };
      },
    } as unknown as GitApi;
    const store = new GraphStore('repo', {
      api,
      channel: () => {
        channel = { onmessage: () => {} };
        return channel as never;
      },
    });
    await store.follow([id(1)], id(1));
    expect([store.commits.length, store.busy, store.more]).toEqual([PAGE, false, true]);
    // Read on to a commit of the next page: it starts where the first one ended.
    expect(await store.ensure(id(PAGE + 3))).toBe(PAGE + 2);
    expect(asked).toEqual([0, PAGE]);
    const ids = store.commits.map((c) => c.id);
    expect([ids.length, new Set(ids).size, store.more]).toEqual([total, total, false]);
    // Each row by its own read's author.
    expect(
      [PAGE - 6, PAGE - 1, PAGE, total - 6, total - 1].map((at) => store.commits[at]?.author.name),
    ).toEqual(['Sam', 'Kim', 'Sam', 'Sam', 'Kim']);
  });

  it('from the top again keeps the height of the rows before it while it streams in their place', async () => {
    // Each read gives 10 rows at once, then the rest when it is told to, then its answer.
    const total = 30;
    let rest: () => void = () => {};
    let channel: { onmessage: (chunk: GraphChunk) => void } = { onmessage: () => {} };
    const api = {
      gitGraph: () => {
        const to = channel;
        const rows = line(1, total, total);
        to.onmessage({
          authors: [{ name: 'Sam', email: 's@x.invalid' }],
          rows: rows.slice(0, 10),
          ordered: true,
        });
        return new Promise((done) => {
          rest = () => {
            to.onmessage({ authors: [], rows: rows.slice(10), ordered: true });
            done({ status: 'ok' as const, data: { total, more: false, ordered: true } });
          };
        });
      },
    } as unknown as GitApi;
    const store = new GraphStore('repo', {
      api,
      channel: () => {
        channel = { onmessage: () => {} };
        return channel as never;
      },
    });
    const first = store.follow([id(1)], id(1));
    // The first read keeps nothing: there was nothing.
    expect([store.commits.length, store.kept]).toEqual([10, 0]);
    rest();
    await first;
    store.lastShown = 4;
    const again = store.follow([id(1), id(2)], id(1));
    // The new rows show once they reach past those on screen; the list stays as high as it was.
    expect([store.commits.length, store.kept, store.busy]).toEqual([10, 30, true]);
    rest();
    await again;
    expect([store.commits.length, store.kept, store.busy]).toEqual([30, 0, false]);
  });
});
