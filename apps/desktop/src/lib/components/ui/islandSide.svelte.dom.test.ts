// A part of a view that stands as an island of its own beside the view's (IslandSide in an Island
// that may be split): two sheets on the frame, the frame between them the part's edge, the view's
// own never moved; the terminal in the view's sheet's foot alone. Elsewhere, and for a second part,
// a column with a line beside it in the view's row.

import { afterEach, describe, expect, it } from 'vitest';
import { flushSync } from 'svelte';
import { islands } from '$lib/layout/island.svelte';
import { $ as one, cleanup, settle, show } from './dom';
import Islanded from './fixtures/Islanded.svelte';

afterEach(cleanup);

const island = () => one('[data-test-island]');

describe('a side island', () => {
  it('splits the island into two sheets, the frame between them its edge', async () => {
    show(Islanded, {});
    await settle();
    const outer = island();
    expect(outer.dataset.islandSplit).toBe('start');
    expect(outer.hasAttribute('data-island')).toBe(false);
    expect(outer.className).not.toContain('surface-sheet');
    const [side, gap, main] = [...outer.children] as HTMLElement[];
    expect(side?.hasAttribute('data-island-side')).toBe(true);
    expect(side?.hasAttribute('data-island')).toBe(true);
    expect(side?.className).toContain('surface-sheet');
    expect(side?.querySelector('[data-test-side]')?.textContent).toBe('side');
    expect(gap?.hasAttribute('data-island-gap')).toBe(true);
    expect(main?.hasAttribute('data-island')).toBe(true);
    expect(main?.hasAttribute('data-island-main')).toBe(true);
    expect(main?.hasAttribute('data-island-view')).toBe(true);
    expect(main?.className).toContain('surface-sheet');
    expect(main?.querySelector('[data-test-view]')).not.toBeNull();
    // Nothing of the side stands in the view's row.
    expect(document.querySelector('[data-island-side-inline]')).toBeNull();
  });

  it('never moves what the view holds as the side comes and goes', async () => {
    const view = $state({ side: false });
    show(Islanded, view);
    await settle();
    const held = one('[data-test-view]');
    expect(island().hasAttribute('data-island')).toBe(true);
    expect(island().className).toContain('surface-sheet');
    expect(island().hasAttribute('data-island-main')).toBe(true);
    view.side = true;
    flushSync();
    await settle();
    expect(island().dataset.islandSplit).toBe('start');
    expect(one('[data-test-view]')).toBe(held);
    view.side = false;
    flushSync();
    await settle();
    expect(island().hasAttribute('data-island-split')).toBe(false);
    expect(one('[data-test-view]')).toBe(held);
  });

  it('stands after the view’s island where it says so', async () => {
    show(Islanded, { at: 'end' });
    await settle();
    const [main, gap, side] = [...island().children] as HTMLElement[];
    expect(island().dataset.islandSplit).toBe('end');
    expect(main?.hasAttribute('data-island-main')).toBe(true);
    expect(gap?.hasAttribute('data-island-gap')).toBe(true);
    expect(side?.hasAttribute('data-island-side')).toBe(true);
  });

  it('says where the main island’s own sheet stands while it is shown, for the terminal', async () => {
    const view = $state({ side: true });
    show(Islanded, view);
    await settle();
    // jsdom measures nothing: the side takes its width of 220 less what the room leaves it.
    const side = one('[data-island-side]');
    const width = Number.parseFloat(side.style.width);
    expect(islands.main).toEqual({ left: width + 8, right: 0 });
    view.side = false;
    flushSync();
    await settle();
    expect(islands.main).toEqual({ left: 0, right: 0 });
  });

  it('stands in the view’s row with a line beside it in an island that is not split', async () => {
    show(Islanded, { split: false });
    await settle();
    expect(island().hasAttribute('data-island-split')).toBe(false);
    const inline = one('[data-island-side-inline]');
    expect(inline.className).toContain('border-r');
    expect(inline.querySelector('[data-test-side]')).not.toBeNull();
    expect(island().querySelector('[data-island-side]')).toBeNull();
  });

  it('leaves a second part in the view’s row until the first gives the side back', async () => {
    const view = $state({ side: true, second: true });
    show(Islanded, view);
    await settle();
    expect(one('[data-island-side] [data-test-side]')).not.toBeNull();
    expect(one('[data-island-side-inline] [data-test-second]')).not.toBeNull();
    view.side = false;
    flushSync();
    await settle();
    expect(one('[data-island-side] [data-test-second]')).not.toBeNull();
    expect(document.querySelector('[data-island-side-inline]')).toBeNull();
  });
});
