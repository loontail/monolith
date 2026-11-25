// The problems of the app over the content (docs/design/redesign/shell.md 2.16): one strip each, its
// one action, closed for this run.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { api, bindings, useApi, type Api, type AppInfo } from '$lib/ipc/client';
import { app, settings } from '$lib/stores';
import ProblemStrip from './ProblemStrip.svelte';

const strips = () =>
  all('[data-problem]').map((el) => [el.dataset.problem, el.textContent?.replace(/\s+/gu, ' ').trim()]);
const button = (problem: string, name: string) => {
  const found = all(`[data-problem="${problem}"] button`).find(
    (el) => (el.getAttribute('aria-label') ?? el.textContent?.trim()) === name,
  );
  if (!found) throw new Error(`no ${name} on ${problem}`);
  return found;
};

const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const settingsSet = vi.fn<Api['settingsSet']>(async () => ok(null));
const openLogsFolder = vi.fn<Api['openLogsFolder']>(async () => ok(null));

beforeEach(() => {
  useApi({ ...bindings, settingsSet, openLogsFolder } as unknown as Api);
  expect(api.settingsSet).toBe(settingsSet);
  app.info = { warnings: [{ code: 'storageFailed', detail: null }], debug: false } as unknown as AppInfo;
});
afterEach(async () => {
  await cleanup();
  useApi(bindings);
  app.info = null;
  settings.failed.clear();
  vi.clearAllMocks();
});

describe('the problem strip', () => {
  it('says what is wrong, with its action; closed it is gone for this run', async () => {
    show(ProblemStrip, {});
    await settle();
    expect(strips()).toEqual([
      ['storageFailed', 'The database could not be opened. Chats and settings are not kept. Open logs'],
    ]);
    await click(button('storageFailed', 'Open logs'));
    expect(openLogsFolder).toHaveBeenCalledTimes(1);
    await click(button('storageFailed', 'Close'));
    expect(strips()).toEqual([]);
    // What says nothing of the user's work is About's.
    app.info = { warnings: [{ code: 'loggingDegraded', detail: null }], debug: false } as unknown as AppInfo;
    await settle();
    expect(strips()).toEqual([]);
  });

  it('a setting that was not saved is saved again by Try again', async () => {
    app.info = null;
    settingsSet.mockResolvedValueOnce({ status: 'error', error: { kind: 'storage', message: 'disk full' } });
    await settings.set('ui.theme', 'light');
    show(ProblemStrip, {});
    await settle();
    expect(strips()).toEqual([['notSaved:1', 'A setting could not be saved: disk full Try again']]);
    await click(button('notSaved:1', 'Try again'));
    await vi.waitFor(() => expect(strips()).toEqual([]));
    expect(settingsSet).toHaveBeenLastCalledWith('ui.theme', 'light');
    expect(settings.theme).toBe('light');
    await settings.set('ui.theme', 'dark');
  });
});
