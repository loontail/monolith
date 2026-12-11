// A long chat's windowed list draws first the rows it starts at, at its end or at the row it was
// left at: no row is drawn only to give way to them in the same update.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { all, cleanup, settle, show } from '@monolith/design-system/dom';
import HarnessOf from './ListHarness.svelte';

const Harness = HarnessOf as unknown as Component<Record<string, unknown>>;

/** Every row's key that was ever in the page, while `run` runs. */
async function drawn(run: () => void): Promise<Set<string>> {
  const seen = new Set<string>();
  const watch = new MutationObserver(() => {
    for (const el of all('[data-key]')) seen.add(el.dataset.key ?? '');
  });
  watch.observe(document.body, { childList: true, subtree: true });
  run();
  await settle();
  watch.disconnect();
  for (const el of all('[data-key]')) seen.add(el.dataset.key ?? '');
  return seen;
}

afterEach(cleanup);

describe('the first rows a long chat draws', () => {
  it('are those at its end', async () => {
    const seen = await drawn(() => show(Harness, { count: 400 }));
    expect(seen.has('r399')).toBe(true);
    expect(seen.has('r0')).toBe(false);
  });

  it('are those at the row it was left at', async () => {
    const seen = await drawn(() => show(Harness, { count: 400, start: { key: 'r200', offset: 0 } }));
    expect([seen.has('r200'), seen.has('r0'), seen.has('r399')]).toEqual([true, false, false]);
  });

  it('are all of a short one', async () => {
    const seen = await drawn(() => show(Harness, { count: 3 }));
    expect([...seen].sort()).toEqual(['r0', 'r1', 'r2']);
  });
});
