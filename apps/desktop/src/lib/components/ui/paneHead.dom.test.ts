// A pane's head (`Bar`) has no line at rest; what scrolls under it ends on its foot line while the
// pane is scrolled (`scrollEdge`) or split (`data-split`), and a `line` bar has it always.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, click, settle, show } from './dom';
import PanedOf from './fixtures/Paned.svelte';

const Paned = PanedOf as unknown as Component<Record<string, unknown>>;

afterEach(cleanup);

const id = (name: string) => $(`[data-testid="${name}"]`);

async function scroll(name: string, top: number): Promise<void> {
  const el = id(name);
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
  await settle();
}

const scrolled = () => id('pane').hasAttribute('data-scrolled');

describe('a pane’s head', () => {
  it('over its pane’s scroller stands over its top, out of the flow, and says so', () => {
    show(Paned, {});
    const head = id('over');
    expect(head.hasAttribute('data-over')).toBe(true);
    expect(head.className).toMatch(/(?:^|\s)absolute(?:\s|$)/);
    expect(head.className).toMatch(/(?:^|\s)top-0(?:\s|$)/);
    expect(id('head').hasAttribute('data-over')).toBe(false);
  });

  it('is a head with no line of its own at rest, and a `line` bar says it always has one', () => {
    show(Paned, {});
    const head = id('head');
    expect(head.hasAttribute('data-pane-head')).toBe(true);
    expect(head.hasAttribute('data-line')).toBe(false);
    expect(head.className).not.toMatch(/(?:^|\s)border-[tb](?:\s|$)/);
    expect(head.className).toMatch(/(?:^|\s)h-\[44px\](?:\s|$)/);
    expect(id('always').hasAttribute('data-line')).toBe(true);
  });

  it('closes what scrolls under it while any list of its pane is scrolled, and not at the top', async () => {
    show(Paned, {});
    expect(scrolled()).toBe(false);
    await scroll('first', 40);
    expect(scrolled()).toBe(true);
    await scroll('second', 12);
    await scroll('first', 0);
    // One list still away from its top.
    expect(scrolled()).toBe(true);
    await scroll('second', 0);
    expect(scrolled()).toBe(false);
  });

  it('lets the line go with a list that goes while scrolled', async () => {
    show(Paned, {});
    await scroll('second', 30);
    expect(scrolled()).toBe(true);
    await click('[data-testid="drop"]');
    expect(document.querySelector('[data-testid="second"]')).toBeNull();
    expect(scrolled()).toBe(false);
  });

  it('marks nothing for a list outside any pane', async () => {
    show(Paned, {});
    await scroll('outside', 50);
    expect(document.querySelectorAll('[data-scrolled]')).toHaveLength(0);
  });
});
