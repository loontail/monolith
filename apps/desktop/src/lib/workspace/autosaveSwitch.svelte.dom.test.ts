// Settings, Save automatically (accounts-settings.md 2.8): off, an edited file stays as it is until
// the user saves it, also when the focus leaves it, and closing its tab asks; on again, what was
// edited meanwhile saves itself after the pause.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RootInfo } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { loadDoc, type Buffer } from './editor/buffer';
import { followAutosave } from './saving.svelte';
import { FilesStore } from './store.svelte';

const ROOT = { id: 'r1', kind: 'project', path: 'C:\\proj', readOnly: false, isFile: false } as RootInfo;
const version = { size: 1, mtimeMs: 1, tag: 't', sha256: 'h' };
const writes = vi.fn(async () => ({ status: 'ok' as const, data: version }));

async function open() {
  const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
  const meta = { encoding: 'utf-8', source: 'bom', bom: false, eol: 'lf', finalNewline: true, lossy: false };
  useWorkspace({
    ...workspaceBindings,
    wsRoots: async () => ok([ROOT]),
    fsStat: async () => ok([{ stat: { isDir: false, size: 1, version }, error: null }]),
    fsOpenText: async () => ok(openedTextBody({ text: 'a\n', meta, version, access: 'writable' } as never)),
    fsWriteText: writes,
    watchRoot: async () => 1,
    wsUnwatch: async () => ok(null),
  } as unknown as WorkspaceApi);
  const store = new FilesStore({ chats: () => [], chatsOf: () => [] });
  const target = { scope: { kind: 'project', id: 'p' }, base: 'C:\\proj', path: 'a.rs' };
  const tab = { id: 'file:x', kind: 'file', title: 'a.rs', target } as TabRef;
  const doc = store.open(tab);
  if (!doc) throw new Error('no doc');
  await loadDoc(doc, store);
  const buffer = doc.buffer as Buffer;
  return { store, doc, buffer, tab };
}

const type = (buffer: Buffer, text: string) =>
  buffer.apply({ changes: { from: 0, insert: text }, userEvent: 'input.type' });

beforeEach(() => {
  vi.useFakeTimers();
  writes.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('Save automatically', () => {
  it('off: nothing saves itself, closing asks, and Ctrl+S still saves', async () => {
    const { store, doc, buffer, tab } = await open();
    let on = $state(true);
    const stop = followAutosave(store, () => on);
    on = false;
    await vi.advanceTimersByTimeAsync(0);
    type(buffer, 'x');
    await vi.advanceTimersByTimeAsync(5_000);
    store.flushAll();
    await vi.advanceTimersByTimeAsync(5_000);
    expect([writes.mock.calls.length, doc.isDirty]).toEqual([0, true]);
    // Closing its tab asks.
    const closed = vi.fn();
    store.closeNow = closed;
    expect(store.hold([tab])).toEqual([tab.id]);
    await vi.advanceTimersByTimeAsync(0);
    expect([store.prompt?.tabs, closed.mock.calls.length, writes.mock.calls.length]).toEqual([[tab], 0, 0]);
    await store.answer('cancel');
    expect(await buffer.save({ format: true })).toBe('saved');
    expect([writes.mock.calls.length, doc.isDirty]).toEqual([1, false]);
    stop();
  });

  it('on again: what was edited meanwhile saves itself after the pause', async () => {
    const { store, doc, buffer } = await open();
    let on = $state(false);
    const stop = followAutosave(store, () => on);
    await vi.advanceTimersByTimeAsync(0);
    type(buffer, 'x');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(writes).not.toHaveBeenCalled();
    on = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect([writes.mock.calls.length, doc.isDirty]).toEqual([1, false]);
    // Off again in the middle of a pause: the save that waited does not come.
    type(buffer, 'y');
    on = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect([writes.mock.calls.length, doc.isDirty]).toEqual([1, true]);
    stop();
  });
});
