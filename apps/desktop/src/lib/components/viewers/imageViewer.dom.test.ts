// The picture viewer's bar: a press on its buttons is never the picture's drag, so a zoomed
// picture's Fit answers the first click.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, cleanup, click, settle, show } from '@monolith/design-system/dom';
import ImageViewer from './ImageViewer.svelte';

afterEach(cleanup);

/** What a viewer is given, as `show` takes it. */
const props: Record<string, unknown> = {
  root: {
    id: 'r',
    fileBase: 'http://monolith-fs.localhost/r/abc/',
    thumbBase: 'http://monolith-fs.localhost/t/abc/',
  },
  target: { path: 'a.png' },
  stat: { version: { tag: '1' } },
  viewer: 'image',
  visible: true,
};

async function zoomed(): Promise<HTMLElement> {
  show(ImageViewer as unknown as Component<Record<string, unknown>>, props);
  const img = $('[data-preview-image]') as HTMLImageElement;
  Object.defineProperty(img, 'naturalWidth', { value: 400 });
  Object.defineProperty(img, 'naturalHeight', { value: 300 });
  img.dispatchEvent(new Event('load'));
  await settle();
  await click($('[data-viewer-bar] button[aria-label="Zoom in"]'));
  return $('[data-image-viewer]');
}

const fitButton = () => $('[data-viewer-bar] button[aria-label="Fit"]');

describe('the picture viewer', () => {
  it('a press on the bar does not capture the pointer for a drag', async () => {
    const stage = await zoomed();
    const capture = vi.fn();
    stage.setPointerCapture = capture;
    await click(fitButton());
    expect(capture).not.toHaveBeenCalled();
    expect(stage.className).not.toContain('cursor-grab');
    expect(fitButton().getAttribute('aria-pressed')).toBe('true');
  });

  it('a press on the picture still drags it', async () => {
    const stage = await zoomed();
    const capture = vi.fn();
    stage.setPointerCapture = capture;
    stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));
    await settle();
    expect(capture).toHaveBeenCalledWith(1);
    expect(stage.className).toContain('cursor-grabbing');
  });
});
