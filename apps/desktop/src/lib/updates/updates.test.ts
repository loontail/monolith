// The app's update in the window: what the notice says of each state, what its cross puts away,
// and that the store asks the core only on a click.

import { describe, expect, it, vi } from 'vitest';
import { en } from '$lib/i18n/en';
import type { Result } from '$lib/runtime/types';
import { canRetry, failureKey, noticeOf, percentOf, shownKey } from './model';
import type { UpdateState, UpdatesPort } from './port';
import { UpdatesStore } from './store.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

function fakePort(first: UpdateState = { kind: 'none' }) {
  let tell: (state: UpdateState) => void = () => {};
  const port = {
    state: vi.fn(async () => ok(first)),
    check: vi.fn(async (): Promise<Result<UpdateState>> => ok({ kind: 'available', version: '0.2.0' })),
    install: vi.fn(async (): Promise<Result<null>> => ok(null)),
    listen: vi.fn(async (onchange: (state: UpdateState) => void) => {
      tell = onchange;
      return () => {};
    }),
  } satisfies UpdatesPort;
  return { port, tell: (state: UpdateState) => tell(state) };
}

describe('the notice', () => {
  it('shows a newer version, its download, its restart and its failure, and nothing else', () => {
    expect(noticeOf({ kind: 'none' }, null)).toBeNull();
    expect(noticeOf({ kind: 'available', version: '0.2.0' }, null)).toEqual({
      kind: 'available',
      version: '0.2.0',
    });
    expect(noticeOf({ kind: 'downloading', version: '0.2.0', received: 50, total: 200 }, null)).toEqual({
      kind: 'downloading',
      version: '0.2.0',
      percent: 25,
      received: 50,
    });
    expect(noticeOf({ kind: 'ready', version: '0.2.0' }, null)?.kind).toBe('ready');
    expect(noticeOf({ kind: 'restarting', version: '0.2.0' }, null)?.kind).toBe('restarting');
    const failed: UpdateState = { kind: 'failed', version: '0.2.0', code: 'offline', message: 'm' };
    expect(noticeOf(failed, null)).toEqual(failed);
  });

  it('closed, stays away until the update changes', () => {
    const available: UpdateState = { kind: 'available', version: '0.2.0' };
    const closed = shownKey(available);
    expect(noticeOf(available, closed)).toBeNull();
    // The same version downloading, failed or newer: it shows again.
    expect(
      noticeOf({ kind: 'downloading', version: '0.2.0', received: 0, total: null }, closed),
    ).not.toBeNull();
    expect(
      noticeOf({ kind: 'failed', version: '0.2.0', code: 'offline', message: '' }, closed),
    ).not.toBeNull();
    expect(noticeOf({ kind: 'available', version: '0.3.0' }, closed)).not.toBeNull();
  });

  it('knows how far the download is only when the server said its size', () => {
    expect(percentOf(10, null)).toBeNull();
    expect(percentOf(10, 0)).toBeNull();
    expect(percentOf(30, 120)).toBe(25);
    expect(percentOf(200, 100)).toBe(100);
  });

  it('words every failure the core names, and offers Try again only where it can help', () => {
    for (const code of [
      'offline',
      'badFeed',
      'badSignature',
      'readOnly',
      'translocated',
      'notAllowed',
      'previousKept',
      'failed',
      'nothingToInstall',
    ])
      expect(en[failureKey(code)], code).toBeTruthy();
    expect(failureKey('somethingNew')).toBe('update.failed.other');
    expect(canRetry('offline')).toBe(true);
    // Where the app runs from keeps it from being replaced: it says what to do instead.
    expect(canRetry('readOnly')).toBe(false);
    expect(canRetry('translocated')).toBe(false);
    expect(en['update.failed.readOnly']).toContain('Applications');
  });
});

describe('the store', () => {
  it('reads what the core knows and follows it; it asks the feed only on a click', async () => {
    const { port, tell } = fakePort({ kind: 'available', version: '0.2.0' });
    const store = new UpdatesStore(() => port);
    await store.load();
    await store.load();
    expect(port.listen).toHaveBeenCalledTimes(1);
    expect(store.notice).toEqual({ kind: 'available', version: '0.2.0' });
    tell({ kind: 'downloading', version: '0.2.0', received: 1, total: 4 });
    expect(store.notice?.kind).toBe('downloading');
    expect(port.check).not.toHaveBeenCalled();
    expect(port.install).not.toHaveBeenCalled();
  });

  it('Check for updates: once, what it found, and why it got no answer', async () => {
    const { port } = fakePort();
    const store = new UpdatesStore(() => port);
    port.check.mockResolvedValueOnce(ok({ kind: 'none' }));
    await store.check();
    expect(port.check).toHaveBeenCalledTimes(1);
    expect(store.newest).toBe(true);
    port.check.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'unavailable', code: 'offline', message: 'no answer' },
    });
    await store.check();
    expect(store.newest).toBe(false);
    expect(store.checkFailed?.message).toBe('no answer');
    await store.check();
    expect(store.checkFailed).toBeNull();
    expect(store.state).toEqual({ kind: 'available', version: '0.2.0' });
  });

  it('a closed notice comes back when a click finds its version again', async () => {
    const { port } = fakePort({ kind: 'available', version: '0.2.0' });
    const store = new UpdatesStore(() => port);
    await store.load();
    store.close();
    expect(store.notice).toBeNull();
    await store.check();
    expect(store.notice?.kind).toBe('available');
  });

  it('Restart to update: a refusal before the core took it up is the update’s failure', async () => {
    const { port } = fakePort({ kind: 'available', version: '0.2.0' });
    const store = new UpdatesStore(() => port);
    await store.load();
    await store.install();
    expect(port.install).toHaveBeenCalledTimes(1);
    expect(store.state.kind).toBe('available');
    port.install.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'unavailable', code: 'readOnly', message: 'the app cannot be replaced' },
    });
    await store.install();
    expect(store.state).toEqual({
      kind: 'failed',
      version: '0.2.0',
      code: 'readOnly',
      message: 'the app cannot be replaced',
    });
  });
});
