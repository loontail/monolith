// What a view holds while the next is on its way: `Held` keeps the last ready value of a store,
// `Latest` the answer of the newest ask, whichever answers last, and a failure of another thing
// stands in its place.

import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import { Held, Latest } from './hold.svelte';

/** An answer that comes when it is told to. */
function later<T>() {
  let give: (value: T) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    give = resolve;
    fail = reject;
  });
  return { promise, give, fail };
}

describe('Held', () => {
  it('keeps the last ready value while the next is not ready, and says it waits', () => {
    const store = $state<{ read: string | null }>({ read: null });
    const held = new Held(() => store.read);
    expect([held.value, held.pending]).toEqual([undefined, true]);
    store.read = 'a';
    flushSync();
    expect([held.value, held.pending]).toEqual(['a', false]);
    store.read = null;
    flushSync();
    expect([held.value, held.pending]).toEqual(['a', true]);
    store.read = 'b';
    flushSync();
    expect([held.value, held.pending]).toEqual(['b', false]);
  });

  it('takes a wrapped null as a value of its own', () => {
    const store = $state<{ repo: string | null; ready: boolean }>({ repo: 'a', ready: true });
    const held = new Held(() => (store.ready ? { repo: store.repo } : null));
    expect(held.value).toEqual({ repo: 'a' });
    store.ready = false;
    store.repo = null;
    flushSync();
    expect([held.value, held.pending]).toEqual([{ repo: 'a' }, true]);
    store.ready = true;
    flushSync();
    expect([held.value, held.pending]).toEqual([{ repo: null }, false]);
  });
});

describe('Latest', () => {
  it('shows what came last while the next is asked for, then the next at once', async () => {
    const latest = new Latest<string>();
    await latest.load('a', () => Promise.resolve('A'));
    const b = later<string>();
    const asking = latest.load('b', () => b.promise);
    expect([latest.value, latest.key, latest.asked, latest.pending]).toEqual(['A', 'a', 'b', true]);
    b.give('B');
    await asking;
    expect([latest.value, latest.key, latest.pending]).toEqual(['B', 'b', false]);
  });

  it('never lets an older answer replace a newer one', async () => {
    const latest = new Latest<string>();
    const [a, b] = [later<string>(), later<string>()];
    const first = latest.load('a', () => a.promise);
    const second = latest.load('b', () => b.promise);
    b.give('B');
    await second;
    a.give('A');
    await first;
    expect([latest.value, latest.key, latest.pending]).toEqual(['B', 'b', false]);
    // Nor an older failure.
    const c = later<string>();
    const third = latest.load('c', () => c.promise);
    latest.set('d', 'D');
    c.fail(new Error('late'));
    await third;
    expect([latest.value, latest.key, latest.error]).toEqual(['D', 'd', null]);
  });

  it('puts a failure of another thing in its place, and keeps what shows through a failed refresh', async () => {
    const latest = new Latest<string, string>();
    await latest.read('a', () => Promise.resolve({ status: 'ok', data: 'A' }));
    await latest.read('a', () => Promise.resolve({ status: 'error', error: 'busy' }));
    expect([latest.value, latest.error]).toEqual(['A', 'busy']);
    await latest.read('b', () => Promise.resolve({ status: 'error', error: 'gone' }));
    expect([latest.value, latest.key, latest.error, latest.pending]).toEqual([undefined, 'b', 'gone', false]);
    await latest.load('c', () => Promise.reject(new Error('thrown')));
    expect((latest.error as unknown as Error).message).toBe('thrown');
    await latest.load('c', () => Promise.resolve('C'));
    expect([latest.value, latest.error]).toEqual(['C', null]);
  });

  it('starts over on clear: nothing shows, and what was asked is not heard', async () => {
    const latest = new Latest<string>();
    await latest.load('a', () => Promise.resolve('A'));
    const b = later<string>();
    const asking = latest.load('b', () => b.promise);
    latest.clear();
    b.give('B');
    await asking;
    expect([latest.value, latest.key, latest.pending]).toEqual([undefined, undefined, false]);
  });
});
