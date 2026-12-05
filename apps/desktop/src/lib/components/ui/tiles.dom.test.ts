// A labelled group of rows in a panel's body with tiles is a tile: its head inside it, over its rows,
// which have no card of their own; folded, its head alone is the tile; one that fills draws no line
// where its rows scrolled, it fades; a field's card is no tile. A body without tiles has none.

import { afterEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, settle, show } from './dom';
import Tiled from './fixtures/Tiled.svelte';

afterEach(cleanup);

describe('a group of rows in a body of tiles', () => {
  it('is a tile with its head inside it, over its rows', async () => {
    show(Tiled, {});
    await settle();
    expect($('[data-panel-body]').dataset.panelBody).toBe('tiles');
    const tile = $('[data-group="rows"]');
    expect(tile.hasAttribute('data-tile')).toBe(true);
    expect(tile.className).toContain('group-tile');
    const [head, card] = [...tile.children];
    expect(head?.textContent).toContain('Not staged');
    expect(head?.querySelector('[data-head-action]')).not.toBeNull();
    expect(head?.className).toContain('h-[30px]');
    expect(card?.hasAttribute('data-card')).toBe(true);
    expect(card?.className).toContain('mt-0.5');
    expect(card?.className.split(' ')).not.toContain('border');
    expect(card?.className).not.toContain('surface-card');
  });

  it('folded, is its head alone', async () => {
    show(Tiled, {});
    await settle();
    const tile = $('[data-group="folded"]');
    expect(tile.hasAttribute('data-tile')).toBe(true);
    expect(tile.querySelector('[data-card]')).toBeNull();
    expect(tile.querySelector('[aria-expanded="false"]')?.className).toContain('rounded-xs');
  });

  it('that fills draws no line where its rows scrolled, and fades them', async () => {
    show(Tiled, {});
    await settle();
    const scroller = $('[data-group="fills"] [data-fill]');
    expect(scroller.hasAttribute('data-fade')).toBe(true);
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => 20 });
    scroller.dispatchEvent(new Event('scroll'));
    await settle();
    expect($('[data-group="fills"] [data-card]').hasAttribute('data-rows-scrolled')).toBe(false);
  });

  it('keeps a field’s card as it is', async () => {
    show(Tiled, {});
    await settle();
    const field = $('[data-group="field"]');
    expect(field.hasAttribute('data-tile')).toBe(false);
    expect($('[data-group="field"] [data-card]').className).toContain('border');
  });

  it('is none in a body without tiles', async () => {
    show(Tiled, { tiles: false });
    await settle();
    expect(all('[data-tile]')).toHaveLength(0);
    expect(all('[data-panel-body]')).toHaveLength(0);
  });
});
