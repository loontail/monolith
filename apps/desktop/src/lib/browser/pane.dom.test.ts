// The pane under what floats over the app (design-system.md 5.7): every overlay of components/ui
// freezes it, a notice only takes its part, a tooltip nothing. And where it is (docs/design/
// browser.md "Placing"): on its slot, and never the tab on screen while something lies over it,
// also before its page has arrived.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import Layers from '$lib/components/ui/fixtures/Layers.svelte';
import type { Rect } from './model';
import { PaneController } from './pane.svelte';
import { ipcBrowser, notConnectedBrowser, useBrowserPort, type BrowserPort, type PaneRect } from './port';

describe('the pane under what floats', () => {
  const SLOT: Rect = { x: 300, y: 100, width: 800, height: 600 };
  const OVER: Rect = { x: 900, y: 60, width: 344, height: 335 };
  const CARD: Rect = { x: 820, y: 620, width: 280, height: 60 };

  let places: (PaneRect | null)[] = [];
  let captures = 0;
  let pane: PaneController;
  let slot: HTMLElement;

  beforeEach(async () => {
    places = [];
    captures = 0;
    // Nothing has a place in happy-dom.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const at = this === slot ? SLOT : this.dataset.overlay === 'notice' ? CARD : OVER;
      return new DOMRect(at.x, at.y, at.width, at.height);
    });
    useBrowserPort({
      ...notConnectedBrowser,
      available: true,
      place: (rect) => {
        places.push(rect);
        return Promise.resolve({ status: 'ok', data: null });
      },
      capture: () => {
        captures++;
        return Promise.resolve({ status: 'ok', data: 'data:image/png;base64,AA' });
      },
    });
    show(Layers, { log: () => undefined });
    slot = document.body.appendChild(document.createElement('div'));
    pane = new PaneController(() => undefined);
    pane.attach(slot, 7);
    await settle();
  });

  afterEach(async () => {
    pane.detach(slot);
    await cleanup();
    useBrowserPort(ipcBrowser);
    vi.restoreAllMocks();
  });

  const last = () => places.at(-1);

  it('is live where nothing floats', () => {
    expect(pane.covered).toBe(false);
    expect(last()).toEqual(SLOT);
  });

  it.each([
    ['menu', '#menu-trigger'],
    ['popover', '#popover-trigger'],
    ['dialog', '#open-dialog'],
    ['sheet', '#open-settings'],
  ])('freezes under a %s and is live again after it', async (kind, trigger) => {
    await click(trigger);
    // No role names it as well: the mark of the registry alone is enough.
    for (const el of all('[role="menu"], [role="dialog"]'))
      if (!el.dataset.overlay) el.removeAttribute('role');
    await settle();
    expect($(`[data-overlay="${kind}"]`)).toBeTruthy();
    expect(pane.covered).toBe(true);
    expect(pane.frozen).toContain('data:image');
    expect(captures).toBe(1);
    expect(last()).toBeNull();
    await press('Escape');
    await settle();
    expect(pane.covered).toBe(false);
    expect(last()).toEqual(SLOT);
  });

  it('freezes under a context menu', async () => {
    $('#context-trigger').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await settle();
    expect(pane.covered).toBe(true);
    expect(last()).toBeNull();
  });

  it('gives a notice its part and stays live, and knows no tooltip', async () => {
    for (const kind of ['notice', 'tooltip']) {
      const el = document.body.appendChild(document.createElement('div'));
      el.dataset.overlay = kind;
    }
    await settle();
    expect(pane.covered).toBe(false);
    expect(captures).toBe(0);
    expect(last()).toEqual({ ...SLOT, height: CARD.y - SLOT.y });
  });
});

describe('where the pane is', () => {
  const SLOT: Rect = { x: 0, y: 40, width: 800, height: 600 };
  const PICTURE = 'data:image/png;base64,AAAA';

  let placed: [PaneRect | null, number | null][];
  let captured: number[];
  /** The panes of a test: each watches the whole document until its slot goes. */
  let panes: { controller: PaneController; slot: HTMLElement }[] = [];

  beforeEach(() => {
    placed = [];
    captured = [];
    useBrowserPort({
      ...notConnectedBrowser,
      place: async (rect, tab) => {
        placed.push([rect, tab]);
        return { status: 'ok', data: null };
      },
      capture: async (tab) => {
        captured.push(tab);
        return { status: 'ok', data: PICTURE };
      },
    } as BrowserPort);
  });
  afterEach(() => {
    for (const { controller, slot } of panes) controller.detach(slot);
    panes = [];
    document.body.innerHTML = '';
    useBrowserPort(notConnectedBrowser);
  });

  /** An element of the app at `rect`. */
  function element(rect: Rect, attributes: Record<string, string> = {}): HTMLElement {
    const el = document.createElement('div');
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    el.getBoundingClientRect = () => new DOMRect(rect.x, rect.y, rect.width, rect.height);
    document.body.append(el);
    return el;
  }

  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  function pane() {
    const shown: (number | null)[] = [];
    const controller = new PaneController((tab) => shown.push(tab));
    const slot = element(SLOT, { 'data-browser-slot': '' });
    panes.push({ controller, slot });
    return { controller, slot, shown };
  }

  it('lies on its slot, and a picture stands in while a menu is over it', async () => {
    const { controller, slot, shown } = pane();
    controller.attach(slot, 7, false, true);
    await settled();
    expect(placed).toEqual([[SLOT, 7]]);
    const menu = element({ x: 700, y: 60, width: 220, height: 200 }, { 'data-overlay': 'menu' });
    controller.update();
    await settled();
    expect([captured, controller.covered, controller.frozen]).toEqual([[7], true, PICTURE]);
    expect(placed.at(-1)).toEqual([null, null]);
    menu.remove();
    controller.update();
    await settled();
    expect([placed.at(-1), controller.covered]).toEqual([[SLOT, 7], false]);
    expect(shown).toEqual([7, null, 7]);
  });

  it('is not the tab on screen while something is over a page that has not arrived', async () => {
    const { controller, slot } = pane();
    const dialog = element({ x: 100, y: 100, width: 400, height: 300 }, { 'data-overlay': 'dialog' });
    controller.attach(slot, 7, false, false);
    await settled();
    // The engine would show the page over the dialog the moment it arrives.
    expect(placed).toEqual([]);
    expect([captured, controller.covered, controller.frozen]).toEqual([[], false, null]);
    // It arrives while the dialog is still there: a picture, and still hidden.
    controller.attach(slot, 7, false, true);
    await settled();
    expect([captured, controller.covered, controller.frozen]).toEqual([[7], true, PICTURE]);
    expect(placed).toEqual([]);
    dialog.remove();
    controller.update();
    await settled();
    expect(placed).toEqual([[SLOT, 7]]);
  });

  it('is placed before its page arrives when nothing is over it, and hidden when a menu opens', async () => {
    const { controller, slot } = pane();
    controller.attach(slot, 7, false, false);
    await settled();
    expect(placed).toEqual([[SLOT, 7]]);
    const menu = element({ x: 10, y: 50, width: 200, height: 100 }, { 'data-overlay': 'menu' });
    controller.update();
    await settled();
    expect([placed.at(-1), captured, controller.covered]).toEqual([[null, null], [], false]);
    // A closed one is over nothing.
    menu.setAttribute('data-state', 'closed');
    controller.update();
    await settled();
    expect(placed.at(-1)).toEqual([SLOT, 7]);
  });

  it('hides when its slot goes, and while the pane shows its own view', async () => {
    const { controller, slot } = pane();
    controller.attach(slot, 7, true, true);
    await settled();
    expect(placed).toEqual([]);
    controller.attach(slot, 7, false, true);
    await settled();
    controller.detach(slot);
    await settled();
    expect(placed).toEqual([
      [SLOT, 7],
      [null, null],
    ]);
  });
});
