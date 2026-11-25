// Format on save runs for the user's own saves only (W4-10): Ctrl+S and Save All ask the
// buffer services first; autosave never does (it would reformat while the user types).

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RootInfo } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import type { Buffer } from './editor/buffer';

const asked = vi.hoisted(() => ({ count: 0 }));
vi.mock('./editor/services', () => ({
  BUFFER_SERVICES: [
    {
      id: 'probe',
      attach: () => undefined,
      detach: () => undefined,
      beforeSave: async () => void asked.count++,
    },
  ],
}));

const { loadDoc } = await import('./editor/buffer');
const { FilesStore } = await import('./store.svelte');

const ROOT = { id: 'r1', kind: 'project', path: 'C:\\proj', readOnly: false, isFile: false } as RootInfo;
const version = { size: 1, mtimeMs: 1, tag: 't', sha256: 'h' };

async function open() {
  const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
  const meta = { encoding: 'utf-8', source: 'bom', bom: false, eol: 'lf', finalNewline: true, lossy: false };
  useWorkspace({
    ...workspaceBindings,
    wsRoots: async () => ok([ROOT]),
    fsStat: async () => ok([{ stat: { isDir: false, size: 1, version }, error: null }]),
    fsOpenText: async () => ok(openedTextBody({ text: 'a\n', meta, version, access: 'writable' } as never)),
    fsWriteText: async () => ok(version),
    watchRoot: async () => 1,
    wsUnwatch: async () => ok(null),
  } as unknown as WorkspaceApi);
  const store = new FilesStore({ chats: () => [], chatsOf: () => [] });
  const target = { scope: { kind: 'project', id: 'p' }, base: 'C:\\proj', path: 'a.rs' };
  const doc = store.open({ id: 'file:x', kind: 'file', title: 'a.rs', target } as TabRef);
  if (!doc) throw new Error('no doc');
  await loadDoc(doc, store);
  const buffer = doc.buffer as Buffer;
  buffer.apply({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
  return { store, doc, buffer };
}

beforeEach(() => void (asked.count = 0));

describe('saves and the buffer services', () => {
  it('autosave never asks them', async () => {
    const { doc } = await open();
    // Autosave saves through the document (autosave.ts).
    expect(await doc.save()).toBe('saved');
    expect(asked.count).toBe(0);
  });

  it('Ctrl+S and Save All ask them once each', async () => {
    const { store, buffer } = await open();
    expect(await buffer.save({ explicit: true })).toBe('saved');
    expect(asked.count).toBe(1);
    buffer.apply({ changes: { from: 0, insert: 'y' }, userEvent: 'input.type' });
    await store.saveAll();
    expect(asked.count).toBe(2);
  });
});
