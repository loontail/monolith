// `Steady` in a DOM: the first wait is LoadingState's, what showed stays (busy, the quiet line on
// it) while the next is on its way, and the next takes its place in one step.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { all, cleanup, settle, show } from './dom';
import { Latest } from './hold.svelte';
import SteadiedOf from './fixtures/Steadied.svelte';

const Steadied = SteadiedOf as unknown as Component<Record<string, unknown>>;

afterEach(cleanup);

function later<T>() {
  let give: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => (give = resolve));
  return { promise, give };
}

const shown = () => all('[data-shown]').map((p) => p.textContent);
const loading = () => all('[data-state-view="loading"]').length;

describe('Steady', () => {
  it('shows a spinner only while nothing showed yet', async () => {
    const latest = new Latest<string>();
    show(Steadied, { of: latest });
    expect([shown(), loading()]).toEqual([[], 0]);
    const a = later<string>();
    const asking = latest.load('a', () => a.promise);
    await settle();
    expect([shown(), loading()]).toEqual([[], 1]);
    a.give('A');
    await asking;
    await settle();
    expect([shown(), loading()]).toEqual([['A'], 0]);
  });

  it('keeps what showed, busy and with its line, until the next comes, then shows the next alone', async () => {
    const latest = new Latest<string>();
    await latest.load('a', () => Promise.resolve('A'));
    show(Steadied, { of: latest });
    const box = () => all('[data-steadied]')[0];
    expect([box()?.dataset.steady, box()?.getAttribute('aria-busy')]).toEqual(['ready', null]);
    const b = later<string>();
    const asking = latest.load('b', () => b.promise);
    await settle();
    expect([shown(), loading(), all('[data-steady-late]').length]).toEqual([['A'], 0, 1]);
    expect([box()?.dataset.steady, box()?.getAttribute('aria-busy')]).toEqual(['pending', 'true']);
    // The same element: nothing between them was drawn anew.
    const before = box();
    b.give('B');
    await asking;
    await settle();
    expect([shown(), all('[data-steady-late]').length, box() === before]).toEqual([['B'], 0, true]);
  });

  it('leaves the line to the view that draws its own, and is busy all the same', async () => {
    const latest = new Latest<string>();
    await latest.load('a', () => Promise.resolve('A'));
    show(Steadied, { of: latest, late: false });
    const b = later<string>();
    const asking = latest.load('b', () => b.promise);
    await settle();
    const box = all('[data-steadied]')[0];
    expect([shown(), all('[data-steady-late]').length, box?.getAttribute('aria-busy')]).toEqual([
      ['A'],
      0,
      'true',
    ]);
    b.give('B');
    await asking;
  });
});
