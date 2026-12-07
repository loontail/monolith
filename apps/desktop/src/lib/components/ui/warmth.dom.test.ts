// The first frost of the page, drawn once while it is idle after its start (`OverlayWarmth`).

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { menuPanel } from './menu/look';
import OverlayWarmth from './OverlayWarmth.svelte';

let shown: Record<string, unknown> | null = null;
const warmth = () => document.querySelector<HTMLElement>('[data-overlay-warmth]');
const wait = (ms: number) => {
  vi.advanceTimersByTime(ms);
  flushSync();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  shown = mount(OverlayWarmth, { target: document.body });
  flushSync();
});
afterEach(async () => {
  if (shown) await unmount(shown);
  shown = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the first frost', () => {
  it('is a menu’s panel coming in, a while after the start, unseen and out of reach', () => {
    wait(1499);
    expect(warmth()).toBeNull();
    wait(1);
    const panel = warmth();
    expect(panel).not.toBeNull();
    for (const part of menuPanel.split(' ').filter((c) => !c.includes('[')))
      expect(panel?.classList).toContain(part);
    expect([panel?.dataset.state, panel?.getAttribute('aria-hidden')]).toEqual(['open', 'true']);
    expect(panel?.classList).toContain('pointer-events-none');
  });

  it('goes with the end of its coming, and by itself where that never ends', () => {
    wait(1500);
    warmth()?.dispatchEvent(new Event('animationend'));
    flushSync();
    expect(warmth()).toBeNull();
    wait(5000);
    expect(warmth()).toBeNull();
  });

  it('goes by itself where its motion never ends', () => {
    wait(1500);
    expect(warmth()).not.toBeNull();
    wait(600);
    expect(warmth()).toBeNull();
  });
});

describe('where the engine says when it is idle', () => {
  it('waits for that, at most a while', async () => {
    await unmount(shown ?? {});
    let idle: (() => void) | null = null;
    vi.stubGlobal('requestIdleCallback', (then: () => void) => ((idle = then), 1));
    vi.stubGlobal('cancelIdleCallback', () => undefined);
    shown = mount(OverlayWarmth, { target: document.body });
    flushSync();
    wait(1500);
    expect(warmth()).toBeNull();
    (idle as (() => void) | null)?.();
    flushSync();
    expect(warmth()).not.toBeNull();
  });
});
