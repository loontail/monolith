// The pane under what floats over the app (design-system.md 5.7): every overlay of components/ui
// freezes it, a notice only takes its part, a tooltip nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import Layers from '$lib/components/ui/fixtures/Layers.svelte';
import type { Rect } from './model';
import { PaneController } from './pane.svelte';
import { ipcBrowser, notConnectedBrowser, useBrowserPort, type PaneRect } from './port';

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

describe('the pane', () => {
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
