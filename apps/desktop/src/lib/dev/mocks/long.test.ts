// The mocks' long chats, which the perf scenes of scripts/ui/chat.mjs open: they have the sizes the
// budgets name (chat.md 2.22: 5,000 items; brief 11: 10,000 items).

import { describe, expect, it } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { ChatTimeline } from '$lib/chat/timeline.svelte';
import { MOCK_AREAS } from './areas';
import { MockWorld } from './world';

describe('the long chats of the mocks', () => {
  it.each([
    ['long', 4000],
    ['long-5k', 5000],
    ['long-10k', 10_000],
  ])('%s has %i items', (flag, items) => {
    const world = new MockWorld(new Set([flag]), Object.values(MOCK_AREAS));
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(
      world
        .session(world.chat('m1'))
        .events.map(chatEvent)
        .filter((e) => e !== null),
    );
    timeline.flush();
    expect(timeline.items).toHaveLength(items);
  });
});
