// The window's focus: a page of the browser pane
// that has the keyboard is the user in this window, though the document lost the focus to it.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import TitleBar from '$lib/components/shell/TitleBar.svelte';
import { $, cleanup, settle, show } from '$lib/components/ui/dom';
import { browser, layout, win } from '$lib/stores';
import { WindowStore } from './window.svelte';

/** It takes no props and uses no runes: its type is a legacy component's. */
const Bar = TitleBar as unknown as Component<Record<string, never>, Record<string, unknown>, ''>;
const blur = () => window.dispatchEvent(new Event('blur'));
const focus = () => window.dispatchEvent(new Event('focus'));

describe('the focus of the window', () => {
  let stop: (() => void) | null = null;
  afterEach(async () => {
    stop?.();
    stop = null;
    await cleanup();
  });

  it('is the document’s, or a page’s of the pane', () => {
    const store = new WindowStore();
    stop = store.init();
    let engine = false;
    store.followEngine(() => engine);
    focus();
    expect(store.focused).toBe(true);
    // A click in a page: the document loses the focus to the engine's window.
    blur();
    engine = true;
    expect([store.engineFocused, store.focused]).toEqual([true, true]);
    // Another program comes forward: the page loses it too.
    engine = false;
    expect(store.focused).toBe(false);
    focus();
    expect(store.focused).toBe(true);
  });

  it('follows what the engine says of its pages', () => {
    stop = win.init();
    blur();
    expect(win.focused).toBe(false);
    browser.apply({ kind: 'focused', tab: 7 });
    expect([win.engineFocused, win.focused]).toEqual([true, true]);
    // Another page's word changes nothing.
    browser.apply({ kind: 'blurred', tab: 8 });
    expect(win.focused).toBe(true);
    browser.apply({ kind: 'blurred', tab: 7 });
    expect(win.focused).toBe(false);
    focus();
  });

  it('keeps the title bar as it is while a page has the keyboard', async () => {
    stop = win.init();
    // Folded, the side bar leaves the brand to the title bar.
    layout.setSideBar(false);
    show(Bar, {});
    await settle();
    const dim = () => $('[data-brand]').classList.contains('opacity-50');
    blur();
    await settle();
    expect(dim()).toBe(true);
    browser.apply({ kind: 'focused', tab: 3 });
    await settle();
    expect(dim()).toBe(false);
    browser.apply({ kind: 'blurred', tab: 3 });
    await settle();
    expect(dim()).toBe(true);
    focus();
    layout.setSideBar(true);
  });
});
