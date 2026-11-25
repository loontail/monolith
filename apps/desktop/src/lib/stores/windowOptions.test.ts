// ADR 0027: the switches of "Window" show what the system has. A refused change leaves the switch
// where it was, with the reason; a system without such an entry has no switch.

import { describe, expect, it, vi } from 'vitest';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { AutostartView, CommandError, NotificationsState, Result } from '$lib/runtime/types';
import { WindowOptionsStore } from './windowOptions.svelte';

const ok = <T>(data: T) => ({ status: 'ok', data }) as Result<T>;
const fail = (message: string, code: string | null = null): Result<never> => ({
  status: 'error',
  error: { kind: 'platform', code, message } as CommandError,
});

function options() {
  const system = {
    view: { on: false, blocked: null } as AutostartView,
    status: 'on' as NotificationsState,
    refuse: null as Result<never> | null,
    read: null as Result<never> | null,
  };
  const opened: string[] = [];
  const set = vi.fn(async (on: boolean) => {
    if (system.refuse) return system.refuse;
    system.view = { on, blocked: null };
    return ok(system.view);
  });
  const rt: Runtime = {
    ...notConnected,
    lifetime: {
      ...notConnected.lifetime,
      autostart: async () => system.read ?? ok(system.view),
      setAutostart: set,
    },
    attention: {
      ...notConnected.attention,
      status: async () => ok(system.status),
      openSettings: async (page) => {
        opened.push(page);
        return ok(null);
      },
    },
  };
  const kept: boolean[] = [];
  const settings = {
    keepInTray: true,
    setKeepInTray: async (on: boolean) => {
      kept.push(on);
      settings.keepInTray = on;
      return true;
    },
  };
  return { store: new WindowOptionsStore(() => rt, settings), system, set, opened, kept };
}

describe('WindowOptionsStore', () => {
  it('reads what the system has', async () => {
    const { store, system } = options();
    expect([store.autostart, store.notifications, store.loaded]).toEqual([null, null, false]);
    await store.load();
    expect(store.autostart).toEqual({ on: false, blocked: null });
    expect([store.notifications, store.loaded]).toEqual(['on', true]);
    // Task Manager turned it off, and Windows' notifications too; the user comes back.
    system.view = { on: false, blocked: 'windows' };
    system.status = 'offInWindows';
    await store.load();
    expect(store.autostart?.blocked).toBe('windows');
    expect(store.notifications).toBe('offInWindows');
  });

  it('shows the answer, not what was asked', async () => {
    const { store, system } = options();
    await store.load();
    const going = store.setAutostart(true);
    expect(store.autostartBusy).toBe(true);
    expect(store.autostart?.on).toBe(false);
    await going;
    expect([store.autostart?.on, store.autostartBusy]).toEqual([true, false]);
    // Refused: the switch stays, with the reason; the next answer clears it.
    system.refuse = fail('Access is denied.');
    await store.setAutostart(false);
    expect([store.autostart?.on, store.autostartError]).toEqual([true, 'Access is denied.']);
    system.refuse = null;
    await store.setAutostart(false);
    expect([store.autostart?.on, store.autostartError]).toEqual([false, null]);
  });

  it('one change at a time, and a read does not undo the one that is out', async () => {
    const { store, set } = options();
    await store.load();
    const going = store.setAutostart(true);
    const second = store.setAutostart(false);
    const read = store.load();
    await Promise.all([going, second, read]);
    expect(set).toHaveBeenCalledTimes(1);
    expect(store.autostart?.on).toBe(true);
  });

  it('a system without such an entry has no switch; an unreadable one says why', async () => {
    const { store, system } = options();
    system.read = fail('not ported', 'unsupported');
    await store.load();
    expect([store.autostart, store.autostartError, store.loaded]).toEqual([null, null, true]);
    system.read = fail('The registry is locked.');
    await store.load();
    expect([store.autostart, store.autostartError]).toEqual([null, 'The registry is locked.']);
  });

  it('"Keep working in the tray" is the stored setting', async () => {
    const { store, kept, opened } = options();
    expect(store.keepInTray).toBe(true);
    expect(await store.setKeepInTray(false)).toBe(true);
    expect([store.keepInTray, kept]).toEqual([false, [false]]);
    await store.openSettings('notifications');
    await store.openSettings('startupApps');
    expect(opened).toEqual(['notifications', 'startupApps']);
  });
});
