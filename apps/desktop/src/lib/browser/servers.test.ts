// The projects' servers are read at once and every 2 s while a blank tab is on screen, and never after
// it is stopped (browser.md 2.2, 6.5).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ipcBrowser,
  notConnectedBrowser,
  useBrowserPort,
  type BrowserResult,
  type LocalServer,
} from './port';
import { LocalServers, SERVERS_EVERY } from './servers.svelte';

let asked: (string | null)[] = [];
let answer: BrowserResult<LocalServer[]> = { status: 'ok', data: [] };

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  useBrowserPort({
    ...notConnectedBrowser,
    available: true,
    localServers: async (project) => {
      asked.push(project);
      return answer;
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  useBrowserPort(ipcBrowser);
});

describe('the servers of the projects', () => {
  it('are read at once and every 2 s, for the project in view, until it stops', async () => {
    answer = { status: 'ok', data: [{ port: 5173, project: 'atlas' }] };
    const servers = new LocalServers();
    let project = 'atlas';
    const stop = servers.start(() => project);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toEqual(['atlas']);
    expect(servers.list).toEqual([{ port: 5173, project: 'atlas' }]);
    project = 'billing';
    await vi.advanceTimersByTimeAsync(SERVERS_EVERY);
    expect(asked).toEqual(['atlas', 'billing']);
    stop();
    await vi.advanceTimersByTimeAsync(SERVERS_EVERY * 5);
    expect(asked).toHaveLength(2);
  });

  it('keep the last list when one cannot be read, and drop an answer that comes after the stop', async () => {
    answer = { status: 'ok', data: [{ port: 3000, project: 'atlas' }] };
    const servers = new LocalServers();
    servers.start(() => null);
    await vi.advanceTimersByTimeAsync(0);
    answer = { status: 'error', error: { kind: 'unavailable', code: 'browserUnsupported', message: 'x' } };
    await vi.advanceTimersByTimeAsync(SERVERS_EVERY);
    expect(servers.list).toEqual([{ port: 3000, project: 'atlas' }]);
    // A start replaces the one before; its answers are its own.
    answer = { status: 'ok', data: [] };
    const stop = servers.start(() => null);
    stop();
    await vi.advanceTimersByTimeAsync(SERVERS_EVERY * 3);
    expect(servers.list).toEqual([{ port: 3000, project: 'atlas' }]);
  });
});
