// The graph read in pages makes the whole, as one read of it would: every commit once, where git
// puts it, each line whole from a commit to its parents, whatever happens between the pages (reads
// the core cuts off with rows still on their way, a read from the top that never shows, the core's
// own choice of order changing, the uncommitted changes coming and going).

import { describe, expect, it } from 'vitest';
import type { GitApi, GraphChunk, StashRef } from '../api';
import { brokenLines } from './continuity';
import { GraphStore } from './store.svelte';

/** A seeded stream of numbers in [0, 1). */
function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

interface Made {
  readonly id: string;
  readonly parents: readonly string[];
  /** Commit time: rebased and imported commits go back in time, a rebase gives many one time. */
  readonly at: number;
}

interface History {
  readonly commits: ReadonlyMap<string, Made>;
  /** The branches' tips. */
  readonly tips: readonly string[];
  /** An old branch's tip, not merged: named later, it changes what a read from the top gives. */
  readonly old: string;
  readonly head: string;
  readonly stashes: readonly StashRef[];
}

/**
 * A random history: a first commit, a branch merged into main, an unrelated history merged in, then
 * main with branches that start, grow, take main in and are merged, some never.
 */
function history(rand: () => number, size: number): History {
  const commits = new Map<string, Made>();
  let time = 1000;
  const make = (parents: string[], back = false): string => {
    const id = `c${commits.size + 1}`;
    if (rand() > 0.3) time += 1 + Math.floor(rand() * 5);
    const before = Math.min(...parents.map((p) => commits.get(p)?.at ?? time));
    const at = back && parents.length > 0 ? before - 1 - Math.floor(rand() * 40) : time;
    commits.set(id, { id, parents, at });
    return id;
  };
  const root = make([]);
  let poc = root;
  for (let i = 0; i < 3; i++) poc = make([poc]);
  let main = make([root, poc]);
  let other = make([]);
  for (let i = 0; i < 3; i++) other = make([other], rand() < 0.3);
  const old = make([main]);
  main = make([main, other]);
  const branches: string[] = [];
  const tips: string[] = [old];
  while (commits.size < size) {
    const r = rand();
    const back = rand() < 0.08;
    const at = Math.floor(rand() * branches.length);
    const branch = branches[at];
    if (r < 0.3) main = make([main], back);
    else if (r < 0.4 || branch === undefined) branches.push(main);
    else if (r < 0.75) branches[at] = make([branch], back);
    else if (r < 0.82) branches[at] = make([branch, main]);
    else {
      main = make([main, branch], back);
      branches.splice(at, 1);
      if (rand() < 0.4) tips.push(branch);
    }
  }
  const ids = [...commits.keys()];
  const stashes: StashRef[] = [0, 1, 2].map((index) => ({
    index,
    oid: `stash${index}`,
    message: `stash ${index}`,
    branch: 'main',
    at: time,
    base: ids[Math.floor(rand() * ids.length)] ?? null,
  }));
  return { commits, tips: [main, ...branches, ...tips.slice(1)], old, head: main, stashes };
}

/** What git gives from `tips`: by `--date-order` (every parent after all its children), or as found. */
function gitOrder(h: History, tips: readonly string[], ordered: boolean): string[] {
  const seen = new Set<string>();
  const reach: string[] = [];
  for (const tip of tips) {
    if (seen.has(tip)) continue;
    seen.add(tip);
    reach.push(tip);
  }
  for (let i = 0; i < reach.length; i++)
    for (const p of h.commits.get(reach[i] ?? '')?.parents ?? [])
      if (!seen.has(p)) {
        seen.add(p);
        reach.push(p);
      }
  const at = (id: string) => h.commits.get(id)?.at ?? 0;
  // A queue by commit time, newest first; the same time keeps the order it came in.
  const queue: string[] = [];
  const put = (id: string) => {
    let i = queue.length;
    while (i > 0 && at(queue[i - 1] ?? '') < at(id)) i--;
    queue.splice(i, 0, id);
  };
  const out: string[] = [];
  if (ordered) {
    const children = new Map<string, number>();
    for (const id of reach)
      for (const p of new Set(h.commits.get(id)?.parents ?? [])) children.set(p, (children.get(p) ?? 0) + 1);
    for (const id of reach) if (!children.get(id)) put(id);
    while (queue.length > 0) {
      const id = queue.shift() ?? '';
      out.push(id);
      for (const p of new Set(h.commits.get(id)?.parents ?? [])) {
        const left = (children.get(p) ?? 0) - 1;
        children.set(p, left);
        if (left === 0) put(p);
      }
    }
    return out;
  }
  const queued = new Set<string>();
  for (const tip of tips)
    if (!queued.has(tip)) {
      queued.add(tip);
      put(tip);
    }
  while (queue.length > 0) {
    const id = queue.shift() ?? '';
    out.push(id);
    for (const p of h.commits.get(id)?.parents ?? [])
      if (!queued.has(p)) {
        queued.add(p);
        put(p);
      }
  }
  return out;
}

/**
 * The core as the webview meets it: each read streams its rows in chunks over its own channel, in
 * order, any of them possibly after the answer; one that is cut off (another read from the top, or
 * nobody looks any more) answers `cancelled` while the chunks it sent are still on their way. A read
 * that does not say its order gets the core's own choice of the moment.
 */
function core(h: History, rand: () => number, chunk: number) {
  interface Flow {
    chunks: GraphChunk[];
    answer: (() => void) | null;
    to: { onmessage: (chunk: GraphChunk) => void };
  }
  const flows: Flow[] = [];
  let next: Flow['to'] = { onmessage: () => {} };
  const state = { ordered: true, cut: false };
  const api = {
    gitGraph: (_repo: string, tips: string[], skip: number, limit: number, asked: boolean | null) => {
      const ordered = asked ?? state.ordered;
      const all = gitOrder(h, tips, ordered);
      let rows = all.slice(skip, skip + limit).map((id) => {
        const c = h.commits.get(id);
        return { id, parents: [...(c?.parents ?? [])], author: 0, at: c?.at ?? 0, subject: id };
      });
      const cut = state.cut && rows.length > chunk;
      if (cut) rows = rows.slice(0, chunk * (1 + Math.floor(rand() * Math.floor(rows.length / chunk))));
      const chunks: GraphChunk[] = [];
      for (let i = 0; i < rows.length; i += chunk)
        chunks.push({
          authors: i === 0 ? [{ name: 'Sam', email: 's@x.invalid' }] : [],
          rows: rows.slice(i, i + chunk),
          ordered,
        });
      return new Promise((resolve) => {
        const answer = cut
          ? { status: 'error', error: { kind: 'refused', code: 'cancelled', message: 'cut off' } }
          : { status: 'ok', data: { total: rows.length, more: skip + limit < all.length, ordered } };
        flows.push({ chunks, answer: () => resolve(answer), to: next });
      });
    },
  } as unknown as GitApi;
  /** Hands on one chunk or one answer, at random, and lets the webview's code run. */
  async function step(): Promise<boolean> {
    const waiting = flows.filter((f) => f.chunks.length > 0 || f.answer);
    const flow = waiting[Math.floor(rand() * waiting.length)];
    if (!flow) return false;
    const chunk = flow.chunks[0];
    if (chunk && (!flow.answer || rand() < 0.6)) {
      flow.chunks.shift();
      flow.to.onmessage(chunk);
    } else {
      const answer = flow.answer;
      flow.answer = null;
      answer?.();
    }
    await new Promise((resolve) => setImmediate(resolve));
    return true;
  }
  return {
    api,
    channel: () => {
      next = { onmessage: () => {} };
      return next as never;
    },
    state,
    step,
    async drain() {
      while (await step());
    },
  };
}

/** What GraphView does: reads on while it is at the foot and the store is idle. */
function readOn(store: GraphStore) {
  if (store.more && !store.busy && store.state === 'ready') void store.loadMore();
}

/**
 * A random history read in random pages while, between them: reads from the top with other tips
 * start, the changes come and go (the rows are laid out again), the core's own choice of order
 * changes (another checkout of the repository found ordering slow), and the core cuts reads off.
 */
async function trial(seed: number) {
  const rand = seeded(seed);
  const h = history(rand, 30 + Math.floor(rand() * 220));
  const page = 2 + Math.floor(rand() * 30);
  const c = core(h, rand, 1 + Math.floor(rand() * 6));
  const store = new GraphStore('repo', { api: c.api, channel: c.channel, page });
  const named = [h.tips, [...h.tips, h.old]] as const;
  void store.follow(named[0], h.head, h.stashes);
  for (let n = 0; n < 60; n++) {
    const r = rand();
    if (r < 0.06) void store.follow(named[Math.floor(rand() * 2)] ?? [], h.head, h.stashes);
    else if (r < 0.14) store.changes = !store.changes;
    else if (r < 0.22) c.state.ordered = !c.state.ordered;
    else if (r < 0.32) c.state.cut = !c.state.cut;
    store.lastShown = Math.floor(rand() * (store.commits.length + 1));
    readOn(store);
    for (let k = Math.floor(rand() * 4); k > 0; k--) await c.step();
  }
  // Calm: nothing is cut off any more, and the store reads to the end.
  c.state.cut = false;
  for (let guard = 0; guard < 10_000 && (store.busy || store.more); guard++) {
    readOn(store);
    if (!(await c.step())) await new Promise((resolve) => setImmediate(resolve));
  }
  await c.drain();
  return { h, store };
}

/** A line of `total` commits, the newest first; a read's answer and chunks as `serve` has them. */
function scripted(
  total: number,
  serve: (
    read: { tips: string[]; skip: number; limit: number; ordered: boolean | null },
    rows: GraphChunk['rows'],
    to: { onmessage: (chunk: GraphChunk) => void },
  ) => unknown,
) {
  const asked: { tips: string[]; skip: number; limit: number; ordered: boolean | null }[] = [];
  let next: { onmessage: (chunk: GraphChunk) => void } = { onmessage: () => {} };
  const api = {
    gitGraph: async (_repo: string, tips: string[], skip: number, limit: number, ordered: boolean | null) => {
      const read = { tips, skip, limit, ordered };
      asked.push(read);
      const rows = Array.from({ length: Math.max(0, Math.min(total, skip + limit) - skip) }, (_, i) => {
        const n = skip + i + 1;
        return {
          id: `c${n}`,
          parents: n < total ? [`c${n + 1}`] : [],
          author: 0,
          at: total - n,
          subject: `${n}`,
        };
      });
      return serve(read, rows, next);
    },
  } as unknown as GitApi;
  const channel = () => {
    next = { onmessage: () => {} };
    return next as never;
  };
  return { api, channel, asked };
}

const ok = (rows: number, more: boolean, ordered = true) => ({
  status: 'ok' as const,
  data: { total: rows, more, ordered },
});
const CUT = { status: 'error' as const, error: { kind: 'refused', code: 'cancelled', message: 'cut off' } };
const chunk = (rows: GraphChunk['rows'], ordered = true): GraphChunk => ({
  authors: [{ name: 'Sam', email: 's@x.invalid' }],
  rows,
  ordered,
});

describe('a page of the graph', () => {
  it('takes no row of a read the core cut off once its answer came: the next page reads them, once', async () => {
    const { api, channel } = scripted(12, ({ skip }, rows, to) => {
      if (skip !== 4) {
        to.onmessage(chunk(rows));
        return ok(rows.length, skip + rows.length < 12);
      }
      // Sent before the core stopped, the second chunk reaches the webview after the answer.
      to.onmessage(chunk(rows.slice(0, 2)));
      setTimeout(() => to.onmessage(chunk(rows.slice(2))));
      return CUT;
    });
    const store = new GraphStore('repo', { api, channel, page: 4 });
    await store.follow(['c1'], 'c1');
    await store.loadMore();
    expect([store.commits.length, store.more, store.busy]).toEqual([6, true, false]);
    // The view at the foot reads on at once, before the late chunk is here.
    const reading = store.loadMore();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await reading;
    while (store.more) await store.loadMore();
    const ids = store.commits.map((c) => c.id);
    expect(ids).toEqual(Array.from({ length: 12 }, (_, i) => `c${i + 1}`));
    expect(brokenLines(store.commits, store.cells, false, true)).toEqual([]);
  });

  it('goes on from the tips its rows were read from, also after a read from the top that never showed', async () => {
    const { api, channel, asked } = scripted(8, ({ skip, tips }, rows, to) => {
      if (tips.includes('other')) return CUT;
      to.onmessage(chunk(rows));
      return ok(rows.length, skip + rows.length < 8);
    });
    const store = new GraphStore('repo', { api, channel, page: 4 });
    await store.follow(['c1'], 'c1');
    await store.follow(['c1', 'other'], 'c1');
    expect([store.commits.length, store.more, store.state]).toEqual([4, true, 'ready']);
    await store.loadMore();
    expect(asked.at(-1)).toMatchObject({ tips: ['c1'], skip: 4 });
    expect(store.commits.map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
  });

  it('asks for the order its rows came in, whatever the core would pick now', async () => {
    const { api, channel, asked } = scripted(8, ({ skip, ordered }, rows, to) => {
      const plain = ordered ?? false;
      to.onmessage(chunk(rows, plain));
      return ok(rows.length, skip + rows.length < 8, plain);
    });
    const store = new GraphStore('repo', { api, channel, page: 4 });
    await store.follow(['c1'], 'c1');
    await store.loadMore();
    expect(asked.map((a) => a.ordered)).toEqual([null, false]);
  });

  it('draws a line whose parent is not read yet to the foot of the list, and on to it with the next page', async () => {
    const { api, channel } = scripted(8, ({ skip }, rows, to) => {
      to.onmessage(chunk(rows));
      return ok(rows.length, skip + rows.length < 8);
    });
    const store = new GraphStore('repo', { api, channel, page: 4 });
    await store.follow(['c1'], 'c1');
    const last = store.cells.at(-1);
    expect(last?.pieces.filter((p) => p.kind === 'out')).toEqual([
      expect.objectContaining({ from: last?.lane, to: last?.lane }),
    ]);
    expect(brokenLines(store.commits, store.cells)).toEqual([]);
    await store.loadMore();
    expect(store.cells[4]?.pieces.filter((p) => p.kind === 'into')).toEqual([
      expect.objectContaining({ from: last?.lane, to: store.cells[4]?.lane }),
    ]);
    expect(brokenLines(store.commits, store.cells, false, true)).toEqual([]);
  });
});

describe('the graph read in pages', () => {
  it('makes the whole history, every line whole, as one read of it would', async () => {
    for (let seed = 1; seed <= 150; seed++) {
      const { h, store } = await trial(seed);
      expect([store.busy, store.more, store.state], `seed ${seed}`).toEqual([false, false, 'ready']);
      const ids = store.commits.filter((c) => !c.stash).map((c) => c.id);
      const same = (whole: readonly string[]) =>
        whole.length === ids.length && whole.every((id, i) => ids[i] === id);
      // As one read gives them, from the tips and in the order of the rows' first page.
      const [byDate, asFound] = [true, false].map((ordered) =>
        [h.tips, [...h.tips, h.old]].map((tips) => gitOrder(h, tips, ordered)),
      );
      expect([...(byDate ?? []), ...(asFound ?? [])].some(same), `seed ${seed}: not one read`).toBe(true);
      // By date, every line goes whole from its commit to its parents.
      if (byDate?.some(same))
        expect(brokenLines(store.commits, store.cells, store.changes, true), `seed ${seed}`).toEqual([]);
    }
  });
});
