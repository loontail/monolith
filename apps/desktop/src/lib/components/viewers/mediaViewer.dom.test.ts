// The player: the app's bar replaces the browser's controls; it plays only when asked, goes where
// the line or the keys say, and Info lists what is known of the file.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import MediaViewer from './MediaViewer.svelte';

afterEach(cleanup);

const props = (path: string, viewer: 'video' | 'audio'): Record<string, unknown> => ({
  root: {
    id: 'r',
    fileBase: 'http://monolith-fs.localhost/r/abc/',
    thumbBase: 'http://monolith-fs.localhost/t/abc/',
  },
  target: { path, base: 'C:\\p' },
  stat: { version: { tag: '1' }, size: 18_400_000 },
  viewer,
  visible: true,
});

let play: ReturnType<typeof vi.fn<(this: HTMLMediaElement) => Promise<void>>>;

beforeEach(() => {
  play = vi.fn(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { value: false, configurable: true });
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { value: true, configurable: true });
    this.dispatchEvent(new Event('pause'));
  });
});

/** A video of 63 s, 1920 × 1080, its facts read. */
async function video(): Promise<HTMLVideoElement> {
  show(MediaViewer as unknown as Component<Record<string, unknown>>, props('docs/intro.mp4', 'video'));
  const el = $('[data-preview-video]') as HTMLVideoElement;
  Object.defineProperty(el, 'duration', { value: 63, configurable: true });
  Object.defineProperty(el, 'videoWidth', { value: 1920 });
  Object.defineProperty(el, 'videoHeight', { value: 1080 });
  el.dispatchEvent(new Event('loadedmetadata'));
  await settle();
  return el;
}

async function key(on: Element, k: string): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  on.dispatchEvent(event);
  await settle();
  return event;
}

const labels = () =>
  all('[data-viewer-bar] button').map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());

describe('the player', () => {
  it('has the app’s bar, not the browser’s controls, and plays only when asked', async () => {
    const el = await video();
    expect(el.hasAttribute('controls')).toBe(false);
    expect(play).not.toHaveBeenCalled();
    expect(labels()).toEqual([
      'Play',
      'Volume',
      'Speed: 1×',
      'Loop',
      'Size of the picture: Fit',
      'About the file',
      'Full screen',
    ]);
    expect($('[data-media-duration]').textContent?.trim()).toBe('1:03');
    await click('[data-media-play]');
    expect(play).toHaveBeenCalledOnce();
    expect($('[data-media-play]').getAttribute('aria-label')).toBe('Pause');
  });

  it('a sound has neither Fit nor full screen', async () => {
    show(MediaViewer as unknown as Component<Record<string, unknown>>, props('docs/theme.ogg', 'audio'));
    await settle();
    expect(labels()).toEqual(['Play', 'Volume', 'Speed: 1×', 'Loop', 'About the file']);
    expect($('[data-media-meta]').textContent?.trim()).toBe('Ogg audio · 17.5 MB');
  });

  it('answers Space, the arrows and M where it has the focus', async () => {
    const el = await video();
    await key(el, ' ');
    expect(play).toHaveBeenCalledOnce();
    await key(el, 'ArrowRight');
    expect(el.currentTime).toBe(5);
    await key(el, 'ArrowLeft');
    await key(el, 'ArrowLeft');
    expect(el.currentTime, 'never before the start').toBe(0);
    await key(el, 'ArrowDown');
    expect(el.volume).toBeCloseTo(0.9);
    await key(el, 'm');
    expect(el.muted).toBe(true);
    // Elsewhere the keys are someone else's.
    const outside = document.createElement('div');
    document.body.append(outside);
    const event = await key(outside, 'ArrowRight');
    expect(event.defaultPrevented).toBe(false);
    expect(el.currentTime).toBe(0);
  });

  it('the line goes where it is clicked, and its keys step', async () => {
    const el = await video();
    const line = $('[data-timeline]');
    expect(line.getAttribute('aria-valuetext')).toBe('0:00 / 1:03');
    line.focus();
    await key(line, 'End');
    expect(el.currentTime).toBe(63);
    await key(line, 'ArrowLeft');
    expect(el.currentTime).toBe(58);
    expect(el.volume, 'the line’s arrows are not the volume’s').toBe(1);
  });

  it('Info lists what is known of the file', async () => {
    await video();
    await click('[data-media-info]');
    const rows = all('[data-media-facts] [data-media-fact]').map((r) =>
      r.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(rows).toEqual([
      'Duration 1:03',
      'Picture 1920 × 1080',
      'Container MP4',
      'Size 17.5 MB',
      'Average bitrate 2.3 Mbit/s',
    ]);
  });
});
