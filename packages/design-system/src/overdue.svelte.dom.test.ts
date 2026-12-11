// `Overdue`: a wait is late once it lasted `GRACE_MS`, through other asks, and no longer as it ends;
// once what showed went unseen (`FADE_MS` after), its spinner stays at least `ALONE_MS`.

import { readFileSync } from 'node:fs';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALONE_MS, FADE_MS, GRACE_MS, Overdue } from './hold.svelte';

afterEach(() => vi.useRealTimers());

/** An Overdue over `store`, and what it says now. */
function overdueOf(store: { pending: boolean; asked: string }) {
  let overdue: Overdue | undefined;
  const stop = $effect.root(() => {
    overdue = new Overdue(() => store.pending && store.asked !== '');
  });
  const late = () => {
    flushSync();
    return overdue?.late;
  };
  return { late, stop };
}

describe('Overdue', () => {
  it('is late once pending lasted the moment, and no longer as it ends while the spinner fades in', () => {
    vi.useFakeTimers();
    const store = $state({ pending: false, asked: 'a' });
    const { late, stop } = overdueOf(store);
    store.pending = true;
    expect(late()).toBe(false);
    vi.advanceTimersByTime(GRACE_MS - 1);
    // Another ask while it waits does not start the moment again.
    store.asked = 'b';
    expect(late()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(late()).toBe(true);
    // What showed is still seen under the spinner fading in: the answer takes its place at once.
    vi.advanceTimersByTime(FADE_MS - 1);
    store.pending = false;
    expect(late()).toBe(false);
    // A wait of its own starts its moment anew.
    store.pending = true;
    vi.advanceTimersByTime(GRACE_MS - 1);
    expect(late()).toBe(false);
    stop();
  });

  it('keeps the spinner its time once what showed went unseen: an answer right after waits for it', () => {
    vi.useFakeTimers();
    const store = $state({ pending: false, asked: 'a' });
    const { late, stop } = overdueOf(store);
    store.pending = true;
    expect(late()).toBe(false);
    vi.advanceTimersByTime(GRACE_MS);
    expect(late()).toBe(true);
    vi.advanceTimersByTime(FADE_MS);
    expect(late()).toBe(true);
    // The answer lands a frame after what showed went unseen: the spinner stays.
    vi.advanceTimersByTime(16);
    store.pending = false;
    expect(late()).toBe(true);
    vi.advanceTimersByTime(ALONE_MS - 17);
    expect(late()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(late()).toBe(false);
    // A wait longer than that ends as it ends.
    store.pending = true;
    expect(late()).toBe(false);
    vi.advanceTimersByTime(GRACE_MS);
    expect(late()).toBe(true);
    vi.advanceTimersByTime(FADE_MS);
    expect(late()).toBe(true);
    vi.advanceTimersByTime(ALONE_MS + 500);
    store.pending = false;
    expect(late()).toBe(false);
    stop();
  });

  it('waits for the spinner to fade in as the stylesheet fades it', () => {
    const sheet = readFileSync('src/styles/tokens.css', 'utf8');
    expect(Number(/--motion-wait: (\d+)ms;/u.exec(sheet)?.[1])).toBe(FADE_MS);
  });
});
