// A labelled group of rows in a panel's body with sections is a section on the island's ground: its
// head over its rows, which have no card of their own; folded, its head alone; one that fills draws
// no line where its rows scrolled, it fades; a field's card is no section. A body without sections
// has none. The line between two sections is theme.css's (scenes: scripts/ui/sections.mjs).

import { afterEach, describe, expect, it } from 'vitest';
import { $, AFTER_SECTION, all, cleanup, settle, show } from './dom';
import Sectioned from './fixtures/Sectioned.svelte';

afterEach(cleanup);

describe('a group of rows in a body of sections', () => {
  it('is a section with its head over its rows', async () => {
    show(Sectioned, {});
    await settle();
    expect($('[data-panel-body]').dataset.panelBody).toBe('sections');
    const section = $('[data-group="rows"]');
    expect(section.hasAttribute('data-group-section')).toBe(true);
    expect(section.className).toContain('group-section');
    const [head, card] = [...section.children];
    expect(head?.textContent).toContain('Not staged');
    expect(head?.querySelector('[data-head-action]')).not.toBeNull();
    expect(head?.className).toContain('h-[30px]');
    expect(card?.hasAttribute('data-card')).toBe(true);
    expect(card?.className).toContain('mt-0.5');
    expect(card?.className.split(' ')).not.toContain('border');
    expect(card?.className).not.toContain('surface-card');
  });

  it('after another one, is parted from it by a line', async () => {
    show(Sectioned, {});
    await settle();
    const sections = all('[data-group-section]');
    expect(sections.map((s) => s.dataset.group)).toEqual(['rows', 'folded', 'fills']);
    expect(sections.map((s) => s.matches(AFTER_SECTION))).toEqual([false, true, true]);
  });

  it('folded, is its head alone, a plate as its rows', async () => {
    show(Sectioned, {});
    await settle();
    const section = $('[data-group="folded"]');
    expect(section.hasAttribute('data-group-section')).toBe(true);
    expect(section.querySelector('[data-card]')).toBeNull();
    expect(section.querySelector('[aria-expanded="false"]')?.className).toContain('rounded-sm');
  });

  it('that fills draws no line where its rows scrolled, and fades them', async () => {
    show(Sectioned, {});
    await settle();
    const scroller = $('[data-group="fills"] [data-fill]');
    expect(scroller.hasAttribute('data-fade')).toBe(true);
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => 20 });
    scroller.dispatchEvent(new Event('scroll'));
    await settle();
    expect($('[data-group="fills"] [data-card]').hasAttribute('data-rows-scrolled')).toBe(false);
  });

  it('keeps a field’s card as it is', async () => {
    show(Sectioned, {});
    await settle();
    const field = $('[data-group="field"]');
    expect(field.hasAttribute('data-group-section')).toBe(false);
    expect($('[data-group="field"] [data-card]').className).toContain('border');
  });

  it('is none in a body without sections', async () => {
    show(Sectioned, { sections: false });
    await settle();
    expect(all('[data-group-section]')).toHaveLength(0);
    expect(all('[data-panel-body]')).toHaveLength(0);
  });
});
