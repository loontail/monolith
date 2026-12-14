// The page's inspector, and only the page's: every way to it (More, F12, Ctrl+Shift+I or ⌥⌘I in the
// view or in the page) asks the engine for the tools of that page, and the app's own webview shows
// no menu of its own in the browser's view or over the page's place, where its Inspect would be the
// app's inspector. The picture of a page beside its docked inspector is not stretched.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chordEvent } from '$lib/browser/model';
import { notConnectedBrowser, useBrowserPort, type BrowserPort } from '$lib/browser/port';
import { Page } from '$lib/browser/store.svelte';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import type { Chord } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import { useOs } from '$lib/platform';
import { browser, browserPane, layout } from '$lib/stores';
import BrowserTabView from './BrowserTabView.svelte';
import MoreMenu from './MoreMenu.svelte';

const View = BrowserTabView as unknown as Component<
  { tab: TabRef; visible: boolean },
  Record<string, unknown>,
  ''
>;
const ok = <T>(data: T) => ({ status: 'ok' as const, data });
let asked: number[];

const port: BrowserPort = {
  ...notConnectedBrowser,
  available: true,
  devTools: async (tab) => {
    asked.push(tab);
    return ok(null);
  },
  focus: async () => ok(null),
};

let page: Page;

function key(code: string, more: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: code, code, bubbles: true, cancelable: true, ...more });
  document.body.dispatchEvent(event);
  return event;
}

/** A chord the page hands over, as the app gets it (stores/index.ts `key`). */
function fromPage(chord: Chord): KeyboardEvent {
  const init = chordEvent(chord);
  if (!init) throw new Error('no key');
  const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
  browser.pageKeys.add(event);
  window.dispatchEvent(event);
  return event;
}

function menuAt(target: Element, x = 5, y = 5): MouseEvent {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX: x,
    clientY: y,
  });
  target.dispatchEvent(event);
  return event;
}

beforeEach(async () => {
  asked = [];
  useBrowserPort(port);
  const id = browser.newTab();
  page = browser.page(id) as Page;
  page.tab = 7;
  page.last = 'http://localhost:5173/';
  show(View, { tab: layout.active, visible: true });
  await settle();
});

afterEach(async () => {
  await cleanup();
  useOs(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const tab of layout.tabs.filter((t) => t.kind === 'browser')) layout.close(tab.id);
  browser.pages.clear();
  useBrowserPort(notConnectedBrowser);
});

describe('the page’s inspector', () => {
  it('opens on F12 and Ctrl+Shift+I, in the view and in the page', async () => {
    expect(key('F12').defaultPrevented).toBe(true);
    expect(key('KeyI', { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(fromPage({ ctrl: true, shift: true, alt: false, key: 0x49 }).defaultPrevented).toBe(true);
    expect(fromPage({ ctrl: false, shift: false, alt: false, key: 0x7b }).defaultPrevented).toBe(true);
    // Not the keys of another system, nor AltGr with them.
    expect(key('KeyI', { metaKey: true, altKey: true }).defaultPrevented).toBe(false);
    expect(key('KeyI', { ctrlKey: true, shiftKey: true, altKey: true }).defaultPrevented).toBe(false);
    await settle();
    expect(asked).toEqual([7, 7, 7, 7]);
  });

  it('opens on ⌥⌘I on macOS, also when the page hands it over', async () => {
    useOs('macos');
    expect(key('KeyI', { metaKey: true, altKey: true }).defaultPrevented).toBe(true);
    // ⌘ is the chord's primary modifier there: what the engine reads as ctrl.
    expect(fromPage({ ctrl: true, shift: false, alt: true, key: 0x49 }).defaultPrevented).toBe(true);
    expect(key('KeyI', { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    await settle();
    expect(asked).toEqual([7, 7]);
  });

  it('is More’s last row, with the system’s keys', async () => {
    await cleanup();
    for (const [os, caps] of [
      ['windows', 'F12'],
      ['macos', '⌥ ⌘ I'],
    ] as const) {
      useOs(os);
      show(MoreMenu, { page });
      await click('[data-browser-menu]');
      const row = all('[data-browser-more] [role="menuitem"]').at(-1) as HTMLElement;
      expect(row.querySelector('[data-keys]')?.textContent?.trim()).toBe(caps);
      await click(row);
      await cleanup();
    }
    expect(asked).toEqual([7, 7]);
  });
});

describe('the slot', () => {
  it('stands a pixel in from the island’s sides and foot, so the page never covers its ring', () => {
    const slot = $('[data-browser-slot]');
    expect([...slot.classList].filter((c) => /^m[xyb]?-/u.test(c))).toEqual(['mx-px', 'mb-px']);
  });
});

describe('the app’s own menu', () => {
  it('never shows in the browser’s view', () => {
    expect(menuAt($('[data-browser-bar]')).defaultPrevented).toBe(true);
    expect(menuAt($('[data-browser-slot]')).defaultPrevented).toBe(true);
    // In a development build its text menu has the app's Inspect too.
    expect(menuAt($('[data-browser-address]')).defaultPrevented).toBe(true);
  });

  it('keeps a text field’s editing menu in a build without the app’s inspector', () => {
    vi.stubEnv('DEV', false);
    expect(menuAt($('[data-browser-address]')).defaultPrevented).toBe(false);
    expect(menuAt($('[data-browser-bar]')).defaultPrevented).toBe(true);
  });

  it('never shows over the page’s place, where a menu or a picture of the page is', () => {
    vi.spyOn($('[data-browser-slot]'), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 100, 800, 600),
    );
    const floating = document.body.appendChild(document.createElement('div'));
    expect(menuAt(floating, 50, 200).defaultPrevented).toBe(true);
    expect(menuAt(floating, 50, 50).defaultPrevented).toBe(false);
    expect(menuAt(floating, 900, 200).defaultPrevented).toBe(false);
  });

  it('is left alone by a view that is not on screen', async () => {
    await cleanup();
    show(View, { tab: layout.active, visible: false });
    await settle();
    expect(menuAt($('[data-browser-bar]')).defaultPrevented).toBe(false);
  });
});

describe('the page’s picture', () => {
  it('keeps its proportions from the top left, where a docked inspector made the page narrower', async () => {
    // WebKit docks the inspector beside the page: the picture is of the page alone, narrower than
    // the slot. Drawn stretched to the slot, the page would look wider than it is.
    browserPane.frozenSize = { width: 800, height: 600 };
    browserPane.frozen = 'data:image/png;base64,iVBORw0KGgo=';
    await settle();
    const picture = $('[data-browser-frozen]') as HTMLImageElement;
    expect(picture.style.width).toBe('800px');
    expect(picture.style.height).toBe('600px');
    expect([...picture.classList]).toEqual(expect.arrayContaining(['object-contain', 'object-left-top']));
    browserPane.frozen = null;
    browserPane.frozenSize = null;
  });
});
