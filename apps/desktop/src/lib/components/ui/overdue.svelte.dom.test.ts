// `Overdue`: a wait is late once it lasted `GRACE_MS`, through other asks, and no longer as it ends.

import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GRACE_MS, Overdue } from './hold.svelte';

afterEach(() => vi.useRealTimers());

describe('Overdue', () => {
  it('is late once pending lasted the moment, and no longer as it ends', () => {
    vi.useFakeTimers();
    const store = $state({ pending: false, asked: 'a' });
    let overdue: Overdue | undefined;
    const stop = $effect.root(() => {
      overdue = new Overdue(() => store.pending && store.asked !== '');
    });
    const late = () => {
      flushSync();
      return overdue?.late;
    };
    store.pending = true;
    expect(late()).toBe(false);
    vi.advanceTimersByTime(GRACE_MS - 1);
    // Another ask while it waits does not start the moment again.
    store.asked = 'b';
    expect(late()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(late()).toBe(true);
    store.pending = false;
    expect(late()).toBe(false);
    // A wait of its own starts its moment anew.
    store.pending = true;
    vi.advanceTimersByTime(GRACE_MS - 1);
    expect(late()).toBe(false);
    stop();
  });
});
