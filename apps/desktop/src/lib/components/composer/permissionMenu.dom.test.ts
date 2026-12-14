// The permission plate's menu: the modes and Bypass, one list, Bypass a row as the others are and
// its words saying it is this chat's. No row turns the opt-in off: another mode leaves Bypass. A
// chat not opted in asks Monolith's question on the Bypass pick (hard constraint 7); one opted in
// picks it at once.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, cleanup, click, show } from '@monolith/design-system/dom';
import { i18n } from '$lib/i18n/index.svelte';
import type { BypassRow } from '$lib/bypass/model';
import { BYPASS_MODE } from '$lib/runtime/types';
import PermissionMenu from './PermissionMenu.svelte';

const t = i18n.t;

afterEach(cleanup);

const rows = () => all('[role="menuitemradio"]');
const words = (el: HTMLElement) => el.textContent?.replace(/\s+/gu, ' ').trim() ?? '';

async function open(mode: string, bypass: BypassRow | null) {
  const calls = { pick: vi.fn(), bypass: vi.fn() };
  show(PermissionMenu, { mode, model: null, bypass, onpick: calls.pick, onbypass: calls.bypass });
  await click('[data-chip="mode"]');
  return calls;
}

describe('the permission menu', () => {
  it('lists Bypass as a row among the modes, in no group of its own, its words saying this chat', async () => {
    await open('default', { kind: 'on' });
    expect(rows().map((r) => words(r).split(' ')[0])).toEqual(['Ask', 'Accept', 'Plan', 'Auto', 'Bypass']);
    // One list: no label over Bypass, no line before it, no row after it.
    const menu = document.querySelector('[role="menu"]');
    expect(menu?.querySelectorAll('[role="separator"]').length ?? 0).toBe(0);
    expect(menu?.textContent).not.toContain('This chat only');
    expect(words(rows().at(-1) as HTMLElement)).toBe(`${t('mode.bypass')} ${t('mode.bypass.hint')}`);
    expect(t('mode.bypass.hint')).toMatch(/this chat/u);
    expect(t('mode.bypass.setup')).toMatch(/this chat/u);
  });

  it('has no row that turns Bypass off, in Bypass, in another mode or while policy blocks it', async () => {
    for (const [mode, bypass] of [
      [BYPASS_MODE, { kind: 'on' }],
      ['acceptEdits', { kind: 'on' }],
      ['default', { kind: 'off', reason: 'policy' }],
    ] as const) {
      await open(mode, bypass);
      expect(rows()).toHaveLength(5);
      expect(rows().some((r) => /turn off/iu.test(words(r)))).toBe(false);
      await cleanup();
    }
  });

  it('leaves Bypass for the mode picked; Bypass again asks nothing once opted in', async () => {
    let calls = await open(BYPASS_MODE, { kind: 'on' });
    await click(rows()[2] as HTMLElement);
    expect(calls.pick).toHaveBeenCalledWith('plan');
    await cleanup();
    calls = await open('plan', { kind: 'on' });
    await click(rows()[4] as HTMLElement);
    expect(calls.pick).toHaveBeenCalledWith(BYPASS_MODE);
    expect(calls.bypass).not.toHaveBeenCalled();
  });

  it('asks Monolith’s question before the opt-in, and picks nothing itself', async () => {
    const calls = await open('default', { kind: 'setup' });
    expect(words(rows()[4] as HTMLElement)).toBe(`${t('mode.bypass')} ${t('mode.bypass.setup')}`);
    await click(rows()[4] as HTMLElement);
    expect(calls.bypass).toHaveBeenCalledOnce();
    expect(calls.pick).not.toHaveBeenCalled();
  });

  it('has no Bypass row where the chat offers none', async () => {
    await open('default', null);
    expect(rows()).toHaveLength(4);
  });
});
