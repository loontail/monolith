// Where the pane is (docs/design/browser.md "Placing"): on its slot, hidden while something of the
// app lies over it, and never the tab on screen while that is so, also before its page has arrived.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PaneController } from './pane.svelte';
import { notConnectedBrowser, useBrowserPort, type BrowserPort, type PaneRect } from './port';

type Rect = { x: number; y: number; width: number; height: number };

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
  el.getBoundingClientRect = () =>
    ({
      ...rect,
      left: rect.x,
      top: rect.y,
      right: rect.x + rect.width,
      bottom: rect.y + rect.height,
    }) as DOMRect;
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

describe('the pane', () => {
  it('lies on its slot, and a picture stands in while a menu is over it', async () => {
    const { controller, slot, shown } = pane();
    controller.attach(slot, 7, false, true);
    await settled();
    expect(placed).toEqual([[SLOT, 7]]);
    const menu = element(
      { x: 700, y: 60, width: 220, height: 200 },
      { 'data-slot': 'dropdown-menu-content' },
    );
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
    element({ x: 100, y: 100, width: 400, height: 300 }, { 'data-slot': 'dialog-content' });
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
    for (const el of document.querySelectorAll('[data-slot="dialog-content"]')) el.remove();
    controller.update();
    await settled();
    expect(placed).toEqual([[SLOT, 7]]);
  });

  it('is placed before its page arrives when nothing is over it, and hidden when a menu opens', async () => {
    const { controller, slot } = pane();
    controller.attach(slot, 7, false, false);
    await settled();
    expect(placed).toEqual([[SLOT, 7]]);
    const menu = element({ x: 10, y: 50, width: 200, height: 100 }, { role: 'menu' });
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
