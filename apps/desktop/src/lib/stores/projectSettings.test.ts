import { describe, expect, it, vi } from 'vitest';
import type { ProjectSettings } from '$lib/ipc/client';
import { ProjectSettingsStore, type ProjectSettingsApi } from './projectSettings.svelte';

const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const refused = (message: string) => ({
  status: 'error' as const,
  error: { kind: 'refused' as const, code: 'folderInvalid', message },
});

const settings = (over: Partial<ProjectSettings> = {}): ProjectSettings => ({
  folders: [],
  chatFolders: [],
  trust: { state: 'trusted', reason: null },
  missing: false,
  ...over,
});

function setup() {
  const api = {
    pickFolder: vi.fn<ProjectSettingsApi['pickFolder']>(async () => ok('D:\\docs')),
    projectSettingsGet: vi.fn<ProjectSettingsApi['projectSettingsGet']>(async () => ok(settings())),
    projectFolderAdd: vi.fn<ProjectSettingsApi['projectFolderAdd']>(async (_id, path) =>
      ok(settings({ folders: [path] })),
    ),
    projectFolderRemove: vi.fn<ProjectSettingsApi['projectFolderRemove']>(async () => ok(settings())),
    projectRelocate: vi.fn<ProjectSettingsApi['projectRelocate']>(async (id, path) =>
      ok({ id, name: 'app', path, missing: false }),
    ),
  };
  const hooks = {
    reloadProjects: vi.fn(async () => {}),
    removeChatFolder: vi.fn(async (): Promise<string | null> => null),
  };
  return { api, hooks, store: new ProjectSettingsStore(api, hooks) };
}

describe('a project’s page', () => {
  it('is read, and says why not, per project', async () => {
    const { api, store } = setup();
    await store.load('a');
    expect(store.of('a')?.trust?.state).toBe('trusted');
    api.projectSettingsGet.mockResolvedValueOnce(refused('locked'));
    await store.load('b');
    expect([store.of('b'), store.failed]).toEqual([undefined, { b: 'locked' }]);
    await store.load('b');
    expect(store.failed).toEqual({});
    api.projectSettingsGet.mockRejectedValueOnce(new Error('no IPC'));
    await store.load('a');
    // What was known stays.
    expect([store.of('a')?.missing, store.failed]).toEqual([false, { a: 'no IPC' }]);
  });

  it('an answer that comes late is no news', async () => {
    const { api, store } = setup();
    let late: (r: Awaited<ReturnType<ProjectSettingsApi['projectSettingsGet']>>) => void = () => {};
    api.projectSettingsGet.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const first = store.load('a');
    await store.load('a');
    late(ok(settings({ missing: true })));
    await first;
    expect(store.of('a')?.missing).toBe(false);
  });
});

describe('a project’s folders', () => {
  it('are added by the picker, one at a time, and taken away', async () => {
    const { api, store } = setup();
    let pick: (r: { status: 'ok'; data: string | null }) => void = () => {};
    api.pickFolder.mockImplementationOnce(() => new Promise((resolve) => (pick = resolve)));
    const first = store.addFolder('a');
    expect(await store.addFolder('a')).toEqual({ ok: false, reason: null });
    pick(ok('D:\\docs'));
    expect(await first).toEqual({ ok: true });
    expect(api.projectFolderAdd).toHaveBeenCalledExactlyOnceWith('a', 'D:\\docs');
    expect(store.of('a')?.folders).toEqual(['D:\\docs']);
    expect(await store.removeFolder('a', 'D:\\docs')).toEqual({ ok: true });
    expect(store.of('a')?.folders).toEqual([]);
  });

  it('a cancelled picker is nothing, a refused folder says why', async () => {
    const { api, store } = setup();
    api.pickFolder.mockResolvedValueOnce(ok(null));
    expect(await store.addFolder('a')).toEqual({ ok: false, reason: null });
    expect(api.projectFolderAdd).not.toHaveBeenCalled();
    api.projectFolderAdd.mockResolvedValueOnce(refused('this folder is kept from chats'));
    expect(await store.addFolder('a')).toEqual({ ok: false, reason: 'this folder is kept from chats' });
    api.projectFolderRemove.mockResolvedValueOnce(refused('not there'));
    expect(await store.removeFolder('a', 'x')).toEqual({ ok: false, reason: 'not there' });
  });

  it('a chat’s own goes through the chat', async () => {
    const { api, hooks, store } = setup();
    expect(await store.removeChatFolder('a', 's1', 'D:\\notes')).toEqual({ ok: true });
    expect(hooks.removeChatFolder).toHaveBeenCalledWith('s1', 'D:\\notes');
    expect(api.projectSettingsGet).toHaveBeenCalledOnce();
    hooks.removeChatFolder.mockResolvedValueOnce('disk full');
    expect(await store.removeChatFolder('a', 's1', 'D:\\notes')).toEqual({ ok: false, reason: 'disk full' });
  });
});

describe('a project whose folder moved', () => {
  it('is located, and read anew', async () => {
    const { api, hooks, store } = setup();
    expect(await store.locate('a')).toEqual({ ok: true });
    expect(api.projectRelocate).toHaveBeenCalledWith('a', 'D:\\docs');
    expect([hooks.reloadProjects.mock.calls.length, api.projectSettingsGet.mock.calls.length]).toEqual([
      1, 1,
    ]);
    api.projectRelocate.mockResolvedValueOnce(refused('this folder belongs to another project'));
    expect(await store.locate('a')).toEqual({ ok: false, reason: 'this folder belongs to another project' });
    expect(hooks.reloadProjects).toHaveBeenCalledOnce();
  });
});
