// A single file the core made a read-only root opens in the editor and in the viewers: both find it
// without asking for its scope's roots.

import { expect, it, vi } from 'vitest';
import type { RootInfo } from '$lib/ipc/bindings';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from './index';
import { pickedFile, pickedRoot, rootOf } from './roots';
import { FilesStore } from './store.svelte';

it('a picked file is a root of its own, for this run', async () => {
  const wsRoots = vi.fn<WorkspaceApi['wsRoots']>(async () => ({ status: 'ok', data: [] }));
  useWorkspace({ ...workspaceBindings, wsRoots });
  const scope = { kind: 'project', id: '' } as const;
  const root = {
    id: 'r1',
    kind: 'pick',
    name: 'THIRD-PARTY.txt',
    path: 'C:/Monolith/THIRD-PARTY.txt',
    readOnly: true,
    isFile: true,
    fileBase: '',
    thumbBase: '',
  } as RootInfo;
  const files = new FilesStore({ chats: () => [], chatsOf: () => [] });
  const other = { scope, base: 'C:/Monolith/other.txt', path: '' };
  expect(await files.rootOf(other)).toBeNull();
  wsRoots.mockClear();
  const target = pickedFile(scope, root);
  expect(target).toEqual({ scope, base: root.path, path: '' });
  expect(pickedRoot({ ...target, base: target.base.toLowerCase() })).toBe(root);
  expect(await rootOf(target)).toBe(root);
  expect(await files.rootOf(target)).toBe(root);
  expect(wsRoots).not.toHaveBeenCalled();
  // Only the file itself, nothing under its name.
  expect(pickedRoot({ ...target, path: 'x' })).toBeNull();
});
