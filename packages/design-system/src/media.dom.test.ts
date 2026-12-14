// The media viewer: over its area, the one shown of all of them, the keys and the strip that go
// through them, the zoom, and what closes it.

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { overlays } from './base/overlays.svelte';
import { $, all, cleanup, click, focused, press, settle, show } from './dom';
import Media from './fixtures/Media.svelte';

let seen: string[] = [];
const log = (what: string) => void seen.push(what);

beforeEach(async () => {
  seen = [];
  show(Media, { log });
  await click('#opener');
});
afterEach(cleanup);

/** The picture arrives at the size it has. */
async function loaded(w = 2000, h = 1000): Promise<void> {
  const img = $('[data-media-image]') as HTMLImageElement;
  Object.defineProperty(img, 'naturalWidth', { value: w });
  Object.defineProperty(img, 'naturalHeight', { value: h });
  img.dispatchEvent(new Event('load'));
  await settle();
}

const zoom = () => $('[data-media-zoom]').textContent?.trim();

describe('the media viewer', () => {
  it('stands over its area, not the window, and says which one it shows of all', () => {
    const viewer = $('[data-media-viewer]');
    expect($('#area').contains(viewer)).toBe(true);
    expect(viewer.getAttribute('aria-label')).toBe('Images of the chat');
    expect($('[data-media-label]').textContent).toBe('Second');
    expect($('[data-media-counter]').textContent?.trim()).toBe('2 / 3');
    expect(overlays.list.map((o) => o.kind)).toEqual(['dialog']);
    expect(focused()).toBe('Images of the chat');
  });

  it('the strip lists all of them, the one shown marked; a click there shows another', async () => {
    const strip = all('[data-media-strip] button');
    expect(strip.map((b) => b.getAttribute('aria-label'))).toEqual(['First', 'Second', 'Third']);
    expect(strip.map((b) => b.getAttribute('aria-current'))).toEqual([null, 'true', null]);
    expect(all('[data-thumb]')).toHaveLength(3);
    await click(strip[2] as HTMLElement);
    expect(seen).toEqual(['change 2']);
    expect($('[data-media-counter]').textContent?.trim()).toBe('3 / 3');
  });

  it('the strip draws the small pictures near the one shown, not all of a long chat', async () => {
    await cleanup();
    show(Media, { log, count: 60 });
    await click('#opener');
    expect(all('[data-media-strip] button')).toHaveLength(60);
    // The second is shown: the first 14 (it and 12 after it) are near it, the rest wait to be seen.
    expect(all('[data-thumb]').map((el) => el.dataset.thumb)).toEqual(
      Array.from({ length: 14 }, (_, i) => `k${i}`),
    );
  });

  it('the arrows go through them round, Home and End to the ends', async () => {
    await press('ArrowRight');
    await press('ArrowRight');
    await press('ArrowLeft');
    await press('Home');
    await press('End');
    expect(seen).toEqual(['change 2', 'change 0', 'change 2', 'change 0', 'change 2']);
  });

  it('zooms by the buttons and the keys, fits again with 0, and a double click goes to its own size', async () => {
    await loaded();
    // happy-dom gives the stage no size: the fit is the picture's own.
    expect(zoom()).toBe('100%');
    await click($('[aria-label="Zoom in"]'));
    expect(zoom()).toBe('125%');
    await press('-');
    await press('-');
    expect(zoom()).toBe('80%');
    await press('0');
    expect(zoom()).toBe('100%');
    expect($('[aria-label="Fit"]').getAttribute('aria-pressed')).toBe('true');
    $('[data-media-stage]').dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true, clientX: 10, clientY: 10 }),
    );
    await settle();
    expect(zoom()).toBe('200%');
    expect($('[aria-label="Fit"]').getAttribute('aria-pressed')).toBe('false');
  });

  it('the percent and 1 go to its own size, never twice it', async () => {
    await loaded(200, 100);
    await press('+');
    expect(zoom()).toBe('125%');
    await click($('[data-media-zoom]'));
    expect(zoom()).toBe('100%');
    await press('-');
    await press('1');
    expect(zoom()).toBe('100%');
    expect($('[aria-label="Fit"]').getAttribute('aria-pressed')).toBe('false');
  });

  it('a new picture comes fitted', async () => {
    await loaded();
    await press('+');
    expect(zoom()).toBe('125%');
    await press('ArrowRight');
    await loaded();
    expect(zoom()).toBe('100%');
  });

  it('another picture leaves the one drawn where it was until it is drawn; a spinner only before', async () => {
    const spinners = () => all('[data-media-stage] .spinner').length;
    expect([spinners(), all('[data-media-previous]').length]).toEqual([1, 0]);
    await loaded();
    const box = (el: HTMLElement) => [el.style.left, el.style.top, el.style.width, el.style.height];
    const drawn = box($('[data-media-image]'));
    // Looked at before any time passes: a loaded machine's settling could let the moment pass.
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        code: 'ArrowRight',
        bubbles: true,
        cancelable: true,
      }),
    );
    flushSync();
    expect([spinners(), all('[data-media-previous]').length]).toEqual([0, 1]);
    expect(box($('[data-media-previous]'))).toEqual(drawn);
    await loaded(800, 600);
    expect([spinners(), all('[data-media-previous]').length]).toEqual([0, 0]);
    // Closed and opened again: the one it shows, alone.
    await press('Escape');
    await click('#opener');
    expect([spinners(), all('[data-media-previous]').length]).toEqual([0, 0]);
  });

  it('the caller’s actions stand beside the close mark', async () => {
    await click($('[aria-label="Copy image"]'));
    expect(seen).toEqual(['copy']);
  });

  it('closes by Esc, by its close mark, and by a click beside the picture', async () => {
    await press('Escape');
    expect(seen).toEqual(['close']);
    await click('#opener');
    await click($('[data-media-actions] [aria-label="Close"]'));
    expect(seen).toEqual(['close', 'close']);
    await click('#opener');
    await click($('[data-media-stage]'));
    expect(seen).toEqual(['close', 'close', 'close']);
  });

  it('a click beside the picture anywhere in the viewer closes it: its bar, the stage, its strip', async () => {
    const beside = [
      () => $('[data-media-viewer]'),
      () => $('[data-media-label]').closest<HTMLElement>('[data-media-beside]:not([data-media-viewer])'),
      () => $('[data-media-stage]'),
      () => $('[data-media-strip]').parentElement,
    ];
    for (const at of beside) {
      if (all('[data-media-viewer]').length === 0) await click('#opener');
      const el = at();
      if (!el) throw new Error('no such part');
      await click(el);
      expect(seen).toEqual(['close']);
      seen = [];
    }
  });

  it('a click on the picture, on a control or its frame, or one that ended a drag keeps it open', async () => {
    await loaded();
    const kept = [
      '[data-media-image]',
      '[data-media-label]',
      '[role="toolbar"]',
      '[data-media-actions]',
      '[data-media-strip]',
      '[aria-label="Next"]',
    ];
    for (const at of kept) await click($(at));
    expect(seen).toEqual(['change 2']);
    expect($('[data-media-viewer]')).toBeTruthy();

    // A drag from the picture that ends beside it (on the stage, the bar) is no click.
    const stage = $('[data-media-stage]');
    const drag = (type: string, x: number, buttons: number) =>
      stage.dispatchEvent(
        new PointerEvent(type, { bubbles: true, button: 0, buttons, clientX: x, clientY: 5, pointerId: 1 }),
      );
    drag('pointerdown', 5, 1);
    drag('pointermove', 60, 1);
    drag('pointerup', 60, 0);
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 60, clientY: 5 }));
    await settle();
    // The second click of a double click, which zooms.
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2, clientX: 5, clientY: 5 }));
    await settle();
    expect(seen).toEqual(['change 2']);
    expect($('[data-media-viewer]')).toBeTruthy();
  });

  it('a click elsewhere in the app closes it and goes on to what it pressed', async () => {
    await click('#elsewhere');
    expect(seen.toSorted()).toEqual(['close', 'elsewhere']);
  });
});
