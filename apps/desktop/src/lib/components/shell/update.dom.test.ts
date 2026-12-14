// The app's update at the foot of the notices: "Update … available" with Restart to update, the
// download's progress, the restart, a failure in words with Try again where it can help, and the
// cross that puts it away. It stands after the other notices, nearest Settings.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import type { Result } from '$lib/runtime/types';
import { layout, notices, updates } from '$lib/stores';
import { updatesPort, useUpdatesPort, type UpdateState, type UpdatesPort } from '$lib/updates/port';
import Notices from './Notices.svelte';

const card = () => document.querySelector<HTMLElement>('[data-update-notice]');
const button = (name: string) =>
  all('[data-update-notice] button').find((el) => el.textContent?.trim() === name);

let live: UpdatesPort;
const install = vi.fn(async (): Promise<Result<null>> => ({ status: 'ok', data: null }));

beforeEach(() => {
  live = updatesPort();
  useUpdatesPort({ ...live, install });
  install.mockClear();
  layout.setSideBar(true);
});

afterEach(async () => {
  useUpdatesPort(live);
  updates.state = { kind: 'none' };
  updates.closed = null;
  notices.items.forEach((n) => notices.dismiss(n.id));
  await cleanup();
});

async function at(state: UpdateState): Promise<void> {
  updates.state = state;
  show(Notices, { place: 'side' });
  await settle();
}

describe('the update notice', () => {
  it('is not there while no newer version is known', async () => {
    await at({ kind: 'none' });
    expect(card()).toBeNull();
    expect(all('[data-update-card]')).toHaveLength(0);
  });

  it('offers the restart of a newer version, which is the click that downloads it', async () => {
    await at({ kind: 'available', version: '0.2.0' });
    expect(card()?.dataset.updateNotice).toBe('available');
    expect(card()?.getAttribute('role')).toBe('status');
    expect(card()?.textContent).toContain('Update 0.2.0 available');
    expect(install).not.toHaveBeenCalled();
    const restart = button('Restart to update');
    if (!restart) throw new Error('no Restart to update');
    await click(restart);
    expect(install).toHaveBeenCalledTimes(1);
  });

  it('stands after the other notices, nearest Settings', async () => {
    notices.push('info', 'Session id copied');
    await at({ kind: 'available', version: '0.2.0' });
    const stack = $('[data-notices="side"]');
    expect(stack.lastElementChild?.hasAttribute('data-update-card')).toBe(true);
  });

  it('lies flat among the notices: no shadow for their scrolling stack to cut at its foot', async () => {
    const states: UpdateState[] = [
      { kind: 'available', version: '0.2.0' },
      { kind: 'downloading', version: '0.2.0', received: 4_500_000, total: 10_000_000 },
      { kind: 'restarting', version: '0.2.0' },
      { kind: 'failed', version: '0.2.0', code: 'offline', message: 'the connection was reset' },
    ];
    show(Notices, { place: 'side' });
    for (const state of states) {
      updates.state = state;
      await settle();
      expect([card()?.dataset.updateNotice, card()?.classList.contains('shadow-pop')]).toEqual([
        state.kind,
        false,
      ]);
    }
  });

  it('shows how far the download is', async () => {
    await at({ kind: 'downloading', version: '0.2.0', received: 4_500_000, total: 10_000_000 });
    expect(card()?.textContent).toContain('Downloading update 0.2.0');
    expect(card()?.textContent).toContain('45 %');
    const bar = card()?.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-valuenow')).toBe('45');
    expect(bar?.getAttribute('aria-label')).toBe('Download of the update');
  });

  it('without the size, says how much came', async () => {
    await at({ kind: 'downloading', version: '0.2.0', received: 2_000_000, total: null });
    expect(card()?.querySelector('[role="progressbar"]')).toBeNull();
    expect(card()?.textContent).toContain('received');
  });

  it('says a failure in words, with Try again where it can help', async () => {
    await at({ kind: 'failed', version: '0.2.0', code: 'offline', message: 'the connection was reset' });
    expect(card()?.getAttribute('role')).toBe('alert');
    expect(card()?.textContent).toContain('Update 0.2.0 was not installed');
    expect(card()?.textContent).toContain('It could not be downloaded: the connection was reset');
    const again = button('Try again');
    if (!again) throw new Error('no Try again');
    await click(again);
    expect(install).toHaveBeenCalledTimes(1);
  });

  it('run from a disk image, says what to do instead of trying again', async () => {
    await at({ kind: 'failed', version: '0.2.0', code: 'readOnly', message: 'x' });
    expect(card()?.textContent).toContain('Drag it to Applications');
    expect(button('Try again')).toBeUndefined();
  });

  it('restarting, has nothing to press', async () => {
    await at({ kind: 'restarting', version: '0.2.0' });
    expect(card()?.textContent).toContain('Restarting to update to 0.2.0');
    expect(all('[data-update-notice] button')).toHaveLength(0);
  });

  it('its cross puts it away until the update changes', async () => {
    await at({ kind: 'available', version: '0.2.0' });
    const close = card()?.querySelector<HTMLElement>('button[aria-label="Close"]');
    if (!close) throw new Error('no cross');
    close.focus();
    await click(close);
    expect(card()).toBeNull();
    // Put away from the keys, it lets go of them: they are not left on a card that went.
    expect(close.contains(document.activeElement)).toBe(false);
    updates.state = { kind: 'downloading', version: '0.2.0', received: 0, total: 100 };
    await settle();
    expect(card()?.dataset.updateNotice).toBe('downloading');
  });
});
