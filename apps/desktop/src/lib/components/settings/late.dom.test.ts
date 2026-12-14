// A wait in a row of Settings shows after the same moment as LoadingState's, never sooner.

import { createRawSnippet, flushSync, type Component } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { LATE_MS } from '@monolith/design-system';
import { all, cleanup, show } from '@monolith/design-system/dom';
import LateOf from './Late.svelte';

const Late = LateOf as unknown as Component<Record<string, unknown>>;

afterEach(async () => {
  vi.useRealTimers();
  await cleanup();
});

it('shows what is on its way once LoadingState would, and not before', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  show(Late, { children: createRawSnippet(() => ({ render: () => '<span data-waiting></span>' })) });
  await vi.advanceTimersByTimeAsync(LATE_MS - 1);
  flushSync();
  expect(all('[data-waiting]')).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  flushSync();
  expect(all('[data-waiting]')).toHaveLength(1);
});
