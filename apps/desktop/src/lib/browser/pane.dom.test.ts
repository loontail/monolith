// The pane under what floats over the app: a menu, a popover, a notice and a tooltip are holes in a
// live page, marked as seen through one; a dialog and the settings window freeze it. Without holes
// every menu and popover freezes it too, a notice takes its rows, and a tooltip is nothing. Nothing but
// the registry is read: a chat that streams beside the page costs the pane nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import Layers from '@monolith/design-system/fixtures/Layers.svelte';
import { overlays } from '@monolith/design-system/overlays';
import { PANEL_RADIUS } from '@monolith/design-system/sizes';
import type { Rect } from './model';
import { FREEZE_CAP_MS, MAX_HOLES, PaneController } from './pane.svelte';
import { ipcBrowser, notConnectedBrowser, useBrowserPort, type PaneHole, type PaneRect } from './port';

const SLOT: Rect = { x: 300, y: 100, width: 800, height: 600 };
const OVER: Rect = { x: 900, y: 60, width: 344, height: 335 };
const CARD: Rect = { x: 820, y: 620, width: 280, height: 60 };
/** Beside the slot: in the side bar. */
const BESIDE: Rect = { x: 20, y: 300, width: 200, height: 40 };

let places: { rect: PaneRect | null; active: number | null; holes: readonly PaneHole[] }[] = [];
let shown: (number | null)[] = [];
let captures = 0;
/** The next capture waits for this, when it is set. */
let capturing: Promise<void> | null = null;
let cutouts = true;
let pane: PaneController;
let slot: HTMLElement;

beforeEach(async () => {
  places = [];
  shown = [];
  captures = 0;
  capturing = null;
  cutouts = true;
  // Nothing has a place in happy-dom.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const at =
      this === slot
        ? SLOT
        : 'beside' in this.dataset
          ? BESIDE
          : this.dataset.overlay === 'notice'
            ? CARD
            : OVER;
    return new DOMRect(at.x, at.y, at.width, at.height);
  });
  // Pictures decode at once, at a size.
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(600);
  useBrowserPort({
    ...notConnectedBrowser,
    available: true,
    place: (rect, active, holes) => {
      places.push({ rect, active, holes });
      return Promise.resolve({ status: 'ok', data: null });
    },
    capture: async () => {
      captures++;
      if (capturing) await capturing;
      return { status: 'ok', data: 'data:image/png;base64,AA' };
    },
  });
  show(Layers, { log: () => undefined });
  slot = document.body.appendChild(document.createElement('div'));
  pane = new PaneController({ shown: (tab) => shown.push(tab), cutouts: () => cutouts });
  pane.attach(slot, 7);
  await settle();
});

afterEach(async () => {
  vi.useRealTimers();
  pane.detach(slot);
  await cleanup();
  useBrowserPort(ipcBrowser);
  vi.restoreAllMocks();
});

const last = () => places.at(-1);

/** An element that registers itself as the primitives do; `beside` the slot, not over it. */
function floating(kind: 'notice' | 'tooltip' | 'menu', radius = 8, beside = false): () => void {
  const el = document.body.appendChild(document.createElement('div'));
  el.dataset.overlay = kind;
  if (beside) el.dataset.beside = '';
  const remove = overlays.add(el, { kind, radius });
  return () => {
    remove();
    el.remove();
  };
}
/** The kinds of what is marked as seen through a hole in the page. */
const marked = () => all('[data-over-page]').map((el) => el.dataset.overlay);

describe('the pane over a live page', () => {
  it('is live where nothing floats, and says so to the menus', () => {
    expect(pane.covered).toBe(false);
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
    expect(document.documentElement.hasAttribute('data-pane-live')).toBe(true);
  });

  it.each([
    ['menu', '#menu-trigger'],
    ['popover', '#popover-trigger'],
  ])('leaves a hole for a %s and stays live', async (kind, trigger) => {
    await click(trigger);
    expect($(`[data-overlay="${kind}"]`)).toBeTruthy();
    expect(pane.covered).toBe(false);
    expect(captures).toBe(0);
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [{ ...OVER, radius: PANEL_RADIUS }] });
    expect(document.documentElement.hasAttribute('data-pane-live')).toBe(true);
    await press('Escape');
    await settle();
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
  });

  it.each([
    ['dialog', '#open-dialog'],
    ['sheet', '#open-settings'],
  ])('freezes under a %s, and the covered tab counts as shown', async (kind, trigger) => {
    await click(trigger);
    expect($(`[data-overlay="${kind}"]`)).toBeTruthy();
    expect(pane.covered).toBe(true);
    expect(pane.frozen).toContain('data:image');
    expect(pane.frozenSize).toEqual({ width: SLOT.width, height: SLOT.height });
    expect(captures).toBe(1);
    expect(last()).toEqual({ rect: null, active: null, holes: [] });
    // Hidden, but on screen for the user: never suspended.
    expect(shown.at(-1)).toBe(7);
    expect(document.documentElement.hasAttribute('data-pane-live')).toBe(false);
    await press('Escape');
    await settle();
    expect(pane.covered).toBe(false);
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
  });

  it('hides the window after 150 ms without a picture: never a dialog under the page', async () => {
    let arrive = () => {};
    capturing = new Promise((done) => (arrive = done));
    // The test's own clock: on a loaded machine the real one passed the 150 ms before the first look.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const opened = click('#open-dialog');
    await vi.advanceTimersByTimeAsync(FREEZE_CAP_MS - 1);
    await opened;
    expect(pane.covered).toBe(true);
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
    await vi.advanceTimersByTimeAsync(31);
    expect(last()).toEqual({ rect: null, active: null, holes: [] });
    expect(pane.frozen).toBeNull();
    vi.useRealTimers();
    // The picture that comes late still stands in.
    arrive();
    await settle();
    expect(pane.frozen).toContain('data:image');
  });

  it('is not the tab on screen while a dialog is over a page that has not arrived', async () => {
    pane.attach(slot, 7, false, false);
    await settle();
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
    await click('#open-dialog');
    // The engine would show the page over the dialog the moment it arrives.
    expect(last()).toEqual({ rect: null, active: null, holes: [] });
    expect([captures, pane.covered]).toEqual([0, false]);
    // It arrives while the dialog is still there: its picture, and still hidden.
    pane.attach(slot, 7, false, true);
    await settle();
    expect([captures, pane.covered]).toEqual([1, true]);
    expect(last()).toEqual({ rect: null, active: null, holes: [] });
    await press('Escape');
    await settle();
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
  });

  it('hides for the pane’s own view, and at once when its slot goes', async () => {
    pane.attach(slot, 7, true);
    await settle();
    expect(last()).toEqual({ rect: null, active: null, holes: [] });
    pane.attach(slot, 7);
    await settle();
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
    pane.detach(slot);
    await settle();
    expect(last()).toEqual({ rect: null, active: null, holes: [] });
    expect(document.documentElement.hasAttribute('data-pane-live')).toBe(false);
  });

  it('gives a notice and a tooltip a hole, and marks them as seen through it', async () => {
    const notice = floating('notice');
    const tooltip = floating('tooltip');
    await settle();
    expect(pane.covered).toBe(false);
    expect(captures).toBe(0);
    expect(last()).toEqual({
      rect: SLOT,
      active: 7,
      holes: [
        { ...CARD, radius: 8 },
        { ...OVER, radius: 8 },
      ],
    });
    expect(marked()).toEqual(['notice', 'tooltip']);
    notice();
    tooltip();
    await settle();
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
  });

  it('marks only what floats over the page: one beside it keeps its frost and its motion', async () => {
    const beside = floating('tooltip', 8, true);
    const over = floating('menu');
    await settle();
    expect(marked()).toEqual(['menu']);
    over();
    await settle();
    expect(marked()).toEqual([]);
    beside();
  });

  it('marks nothing over a page that is still, nor when it goes', async () => {
    const menu = floating('menu');
    await settle();
    expect(marked()).toEqual(['menu']);
    await click('#open-dialog');
    // The dialog's panel comes once, with its motion and its frost, over the picture.
    expect(pane.covered).toBe(true);
    expect(marked()).toEqual([]);
    await press('Escape');
    await settle();
    expect(marked()).toEqual(['menu']);
    pane.detach(slot);
    await settle();
    expect(marked()).toEqual([]);
    pane.attach(slot, 7);
    menu();
  });

  it('cuts at most eight holes', async () => {
    const gone = Array.from({ length: MAX_HOLES + 3 }, () => floating('menu'));
    await settle();
    expect(last()?.holes).toHaveLength(MAX_HOLES);
    for (const remove of gone) remove();
  });

  it('reads nothing but the registry', async () => {
    // A menu drawn by hand, and a whole chat streaming beside the page: the pane does not see them.
    const own = document.body.appendChild(document.createElement('div'));
    own.setAttribute('role', 'menu');
    for (let i = 0; i < 50; i++) document.body.appendChild(document.createElement('p')).textContent = 'row';
    await settle();
    const before = places.length;
    expect(pane.covered).toBe(false);
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
    for (let i = 0; i < 50; i++) document.body.appendChild(document.createElement('p'));
    await settle();
    expect(places.length).toBe(before);
  });

  it('closes menus and popovers when the page takes the focus, and leaves dialogs', async () => {
    await click('#menu-trigger');
    expect(all('[data-overlay="menu"]')).toHaveLength(1);
    window.dispatchEvent(new FocusEvent('blur'));
    await settle();
    expect(all('[data-overlay="menu"]')).toHaveLength(0);
    await click('#open-dialog');
    window.dispatchEvent(new FocusEvent('blur'));
    await settle();
    expect(all('[data-overlay="dialog"]')).toHaveLength(1);
  });
});

describe('the pane of an engine without holes', () => {
  beforeEach(async () => {
    cutouts = false;
    pane.update();
    await settle();
  });

  it('freezes under a menu, and casts the menus their shadow', async () => {
    expect(document.documentElement.hasAttribute('data-pane-live')).toBe(false);
    await click('#menu-trigger');
    expect(pane.covered).toBe(true);
    expect(last()).toEqual({ rect: null, active: null, holes: [] });
    await press('Escape');
    await settle();
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
  });

  it('gives a notice its rows and stays live', async () => {
    const notice = floating('notice');
    await settle();
    expect(pane.covered).toBe(false);
    expect(captures).toBe(0);
    expect(last()).toEqual({ rect: { ...SLOT, height: CARD.y - SLOT.y }, active: 7, holes: [] });
    notice();
  });

  it('knows no tooltip: it neither stills the page nor takes its rows', async () => {
    const tooltip = floating('tooltip');
    await settle();
    expect([pane.covered, captures]).toEqual([false, 0]);
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
    expect(marked()).toEqual([]);
    tooltip();
  });

  it('takes a new picture when asked while it is covered', async () => {
    await click('#open-dialog');
    expect(captures).toBe(1);
    await pane.refresh();
    expect(captures).toBe(2);
    expect(pane.frozen).toContain('data:image');
  });
});

describe('the pane beside an element in full screen', () => {
  /** What the document says fills the screen, until the returned function is called. */
  function fullscreen(el: Element | null): () => void {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => el });
    document.dispatchEvent(new Event('fullscreenchange'));
    return () => {
      Reflect.deleteProperty(document, 'fullscreenElement');
      document.dispatchEvent(new Event('fullscreenchange'));
    };
  }

  it('hides under a video in full screen, and its tab still counts as shown', async () => {
    const video = document.body.appendChild(document.createElement('div'));
    const leave = fullscreen(video);
    await settle();
    expect(last()).toEqual({ rect: null, active: null, holes: [] });
    expect(shown.at(-1)).toBe(7);
    expect(captures).toBe(0);
    leave();
    await settle();
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
    video.remove();
  });

  it('stays where the element in full screen holds its slot', async () => {
    const around = document.body.appendChild(document.createElement('div'));
    around.appendChild(slot);
    const leave = fullscreen(around);
    await settle();
    expect(last()).toEqual({ rect: SLOT, active: 7, holes: [] });
    leave();
    document.body.appendChild(slot);
    around.remove();
  });
});
