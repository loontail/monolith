// The window's focus: a page of the browser pane
// that has the keyboard is the user in this window, though the document lost the focus to it.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import TitleBar from '$lib/components/shell/TitleBar.svelte';
import Controls from '$lib/components/shell/WindowControls.svelte';
import { $, cleanup, settle, show } from '@monolith/design-system/dom';
import { useOs } from '$lib/platform';
import { browser, win } from '$lib/stores';
import { WindowStore } from './window.svelte';

/** It takes no props and uses no runes: its type is a legacy component's. */
const WindowControls = Controls as unknown as Component<Record<string, never>, Record<string, unknown>, ''>;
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

  it('keeps the caption buttons as they are while a page has the keyboard', async () => {
    stop = win.init();
    show(WindowControls, {});
    await settle();
    const dim = () => $('[data-measure="window-control"]').classList.contains('text-muted');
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
  });
});

describe("the room of the system's buttons", () => {
  afterEach(async () => {
    useOs(null);
    win.fullscreen = false;
    await cleanup();
  });

  it('is at the left on macOS, but not in full screen, where the traffic lights are gone', async () => {
    const store = new WindowStore();
    expect(store.buttonsAtLeft).toBe(false);
    useOs('macos');
    expect(store.buttonsAtLeft).toBe(true);
    store.fullscreen = true;
    expect(store.buttonsAtLeft).toBe(false);
    // The title bar's head leaves the room only while they are there, and has no brand on macOS.
    show(TitleBar as unknown as Component<Record<string, never>>, {});
    await settle();
    const band = $('[data-measure="title-left"]');
    expect(band.className).toContain('pl-traffic-lights');
    expect(document.querySelector('[data-brand]')).toBeNull();
    win.fullscreen = true;
    await settle();
    expect(band.className).toContain('pl-title-x');
  });
});
