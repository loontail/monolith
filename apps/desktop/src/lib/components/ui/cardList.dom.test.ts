// A card of rows that fills (CardList `fill`): the height it keeps is read once a layout is done (a
// size observer's report), never right after its rows change, which would make the browser lay out
// at once at every few px of a long list's scroll; what it is made of coming or going finds it again;
// whether its rows are scrolled is read once a frame.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, cleanup, click, measureCuts, resizeCuts, settle, show } from './dom';
import FillingOf from './fixtures/Filling.svelte';

const Filling = FillingOf as unknown as Component<Record<string, unknown>>;

afterEach(cleanup);

describe('a card of rows that fills', () => {
  it('reads the height it keeps when what it is made of changes its size, not when its rows change', async () => {
    measureCuts(() => 300);
    show(Filling, {});
    await settle();
    const list = $('[data-testid="list"]');
    const read = vi.spyOn(list, 'getBoundingClientRect');
    for (let i = 0; i < 3; i++) await click('[data-testid="shift"]');
    expect($('[data-testid="rows"]').textContent).toContain('row 3');
    expect(read).not.toHaveBeenCalled();
    await resizeCuts(() => 320);
    expect(read).toHaveBeenCalled();
    expect(list.style.minHeight).toMatch(/px$/);
  });

  it('finds what it is made of again when a part comes under its scroller', async () => {
    measureCuts(() => 300);
    show(Filling, {});
    await settle();
    const read = vi.spyOn($('[data-testid="list"]'), 'getBoundingClientRect');
    await click('[data-testid="more"]');
    expect($('[data-testid="line"]')).toBeTruthy();
    // The line is watched from now on: its report reads the height again.
    expect(read).toHaveBeenCalled();
  });

  it('says its rows are scrolled at the frame after they scroll', async () => {
    measureCuts(() => 300);
    show(Filling, {});
    await settle();
    const scroller = $('[data-testid="scroller"]');
    const card = $('[data-testid="list"] [data-card]');
    expect(card.hasAttribute('data-rows-scrolled')).toBe(false);
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => 20 });
    scroller.dispatchEvent(new Event('scroll'));
    await settle();
    expect(card.hasAttribute('data-rows-scrolled')).toBe(true);
  });
});
