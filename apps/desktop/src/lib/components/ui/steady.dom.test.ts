// `Steady` in a DOM: the first wait is LoadingState's; what showed stays (busy) for a moment while
// the next is on its way, then gives way to a spinner in the middle of its box, and the next takes
// the spinner's place in one step.

import { flushSync, type Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, cleanup, settle, show } from './dom';
import { GRACE_MS, Latest } from './hold.svelte';
import SteadiedOf from './fixtures/Steadied.svelte';

const Steadied = SteadiedOf as unknown as Component<Record<string, unknown>>;

afterEach(async () => {
  vi.useRealTimers();
  await cleanup();
});

function later<T>() {
  let give: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => (give = resolve));
  return { promise, give };
}

const shown = () => all('[data-shown]').map((p) => p.textContent);
const loading = () => all('[data-state-view="loading"]').length;
const box = () => all('[data-steadied]')[0];
/** The spinner that stands in place of what showed. */
const late = () => all('[data-steady-late]');
/** Time goes on by `ms`, and what it changed is drawn. */
function pass(ms: number): void {
  vi.advanceTimersByTime(ms);
  flushSync();
}

describe('Steady', () => {
  it('shows a spinner only while nothing showed yet', async () => {
    const latest = new Latest<string>();
    show(Steadied, { of: latest });
    expect([shown(), loading()]).toEqual([[], 0]);
    const a = later<string>();
    const asking = latest.load('a', () => a.promise);
    await settle();
    expect([shown(), loading(), late().length]).toEqual([[], 1, 0]);
    a.give('A');
    await asking;
    await settle();
    expect([shown(), loading()]).toEqual([['A'], 0]);
  });

  it('keeps what showed, busy, for a moment: what comes in it takes its place with no spinner', async () => {
    vi.useFakeTimers();
    const latest = new Latest<string>();
    await latest.load('a', () => Promise.resolve('A'));
    show(Steadied, { of: latest });
    expect([box()?.dataset.steady, box()?.getAttribute('aria-busy')]).toEqual(['ready', null]);
    const b = later<string>();
    const asking = latest.load('b', () => b.promise);
    flushSync();
    pass(GRACE_MS - 1);
    expect([shown(), loading(), box()?.classList.contains('invisible')]).toEqual([['A'], 0, false]);
    expect([box()?.dataset.steady, box()?.getAttribute('aria-busy')]).toEqual(['pending', 'true']);
    const before = box();
    b.give('B');
    await asking;
    flushSync();
    pass(GRACE_MS);
    expect([shown(), loading(), box() === before, box()?.dataset.steady]).toEqual([['B'], 0, true, 'ready']);
  });

  it('gives way to a spinner in the middle of its box past the moment, until the next comes', async () => {
    vi.useFakeTimers();
    const latest = new Latest<string>();
    await latest.load('a', () => Promise.resolve('A'));
    show(Steadied, { of: latest });
    const b = later<string>();
    const asking = latest.load('b', () => b.promise);
    flushSync();
    pass(GRACE_MS);
    // What showed is laid out still, unseen, with the spinner over it: seen, in the middle of the box.
    expect([shown(), box()?.classList.contains('invisible'), box()?.dataset.late]).toEqual([
      ['A'],
      true,
      'true',
    ]);
    const spinner = late()[0];
    expect([late().length, spinner?.parentElement === box(), spinner?.dataset.loading]).toEqual([
      1,
      true,
      'page',
    ]);
    expect(['visible', 'absolute', 'inset-0'].every((c) => spinner?.classList.contains(c))).toBe(true);
    // It shows at once: the moment it waited was the one of what showed.
    expect(spinner?.getAttribute('style')).toContain('--late: 0ms');
    // Another ask meanwhile goes on waiting with it.
    const c = later<string>();
    const again = latest.load('c', () => c.promise);
    flushSync();
    expect(late()).toHaveLength(1);
    const before = box();
    c.give('C');
    await again;
    flushSync();
    expect([shown(), late().length, box()?.classList.contains('invisible'), box() === before]).toEqual([
      ['C'],
      0,
      false,
      true,
    ]);
    expect(box()?.dataset.late).toBeUndefined();
    b.give('B');
    await asking;
  });

  it('puts a line of spinner in place of a row of things past the moment', async () => {
    vi.useFakeTimers();
    const latest = new Latest<string>();
    await latest.load('a', () => Promise.resolve('A'));
    show(Steadied, { of: latest, scale: 'row' });
    const b = later<string>();
    const asking = latest.load('b', () => b.promise);
    flushSync();
    pass(GRACE_MS);
    expect([shown(), late()[0]?.dataset.loading, box()?.classList.contains('invisible')]).toEqual([
      [],
      'row',
      false,
    ]);
    b.give('B');
    await asking;
    flushSync();
    expect([shown(), late().length]).toEqual([['B'], 0]);
  });

  it('leaves the giving way to the view that does it itself, and tells it when', async () => {
    vi.useFakeTimers();
    const latest = new Latest<string>();
    await latest.load('a', () => Promise.resolve('A'));
    show(Steadied, { of: latest, hides: false });
    const b = later<string>();
    const asking = latest.load('b', () => b.promise);
    flushSync();
    pass(GRACE_MS);
    expect([shown(), late().length, box()?.classList.contains('invisible'), box()?.dataset.late]).toEqual([
      ['A'],
      0,
      false,
      'true',
    ]);
    expect(box()?.getAttribute('aria-busy')).toBe('true');
    b.give('B');
    await asking;
    flushSync();
    expect(box()?.dataset.late).toBeUndefined();
  });
});
