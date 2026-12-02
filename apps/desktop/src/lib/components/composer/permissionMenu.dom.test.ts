// The permission plate's menu of a chat opted in to Bypass ends with "Turn off Bypass for this
// chat", whatever mode it is in, and policy's block of Bypass leaves it there; a chat that is not
// opted in, and New chat's draft, have no such row.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, cleanup, click, show } from '$lib/components/ui/dom';
import { i18n } from '$lib/i18n/index.svelte';
import type { BypassRow } from '$lib/bypass/model';
import PermissionMenu from './PermissionMenu.svelte';

const t = i18n.t;

afterEach(cleanup);

async function open(mode: string, bypass: BypassRow, off?: () => void): Promise<HTMLElement | undefined> {
  show(PermissionMenu, { mode, model: null, bypass, onpick: () => {}, onbypassOff: off });
  await click('[data-chip="mode"]');
  return all('[role="menuitemradio"]').find((r) => r.textContent?.includes(t('mode.bypass.turnOff')));
}

describe('turning Bypass off for a chat', () => {
  it('is the last row of an opted-in chat, in Bypass or another mode, and runs on its click', async () => {
    const off = vi.fn();
    const row = await open('bypassPermissions', { kind: 'on' }, off);
    expect(row).toBeDefined();
    if (row) await click(row);
    expect(off).toHaveBeenCalledOnce();
    await cleanup();
    expect(await open('acceptEdits', { kind: 'on' }, vi.fn())).toBeDefined();
  });

  it('stays while policy blocks Bypass; is not there before the opt-in or without a chat', async () => {
    expect(await open('default', { kind: 'off', reason: 'policy', canTurnOff: true }, vi.fn())).toBeDefined();
    await cleanup();
    expect(
      await open('default', { kind: 'off', reason: 'worktreeRemoved', canTurnOff: false }, vi.fn()),
    ).toBe(undefined);
    await cleanup();
    expect(await open('default', { kind: 'setup' }, vi.fn())).toBeUndefined();
    await cleanup();
    // New chat's draft: its opt-in is the Bypass pick itself.
    expect(await open('bypassPermissions', { kind: 'on' })).toBeUndefined();
  });
});
