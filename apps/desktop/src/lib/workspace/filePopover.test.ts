// What the file popover and a link do to an open file, without a window: its line breaks, indentation,
// encoding, language and place, and its file's new name.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileVersion, RootInfo, SaveEncoding } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { type Buffer, loadDoc } from './editor/buffer';
import { BUFFER_SERVICES } from './editor/services';
import { serialize } from './eol';
import { FilesStore } from './store.svelte';

const ROOT = { id: 'r1', kind: 'project', name: 'proj', path: 'C:\\proj', readOnly: false } as RootInfo;
const tab = (path: string): TabRef => ({
  id: `file:c:\\proj|${path}`,
  kind: 'file',
  title: path,
  projectId: 'p1',
  target: { scope: { kind: 'project', id: 'p1' }, base: 'C:\\proj', path },
});

function disk(text: string, refuse: string | null = null) {
  const state = {
    text,
    n: 1,
    writes: [] as { text: string; encoding: SaveEncoding }[],
    /** The encodings every write asked for, refused or not. */
    asked: [] as SaveEncoding[],
  };
  const version = (): FileVersion => ({
    size: state.text.length,
    mtimeMs: 1,
    tag: `t${state.n}`,
    sha256: null,
  });
  const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
  const api: Partial<WorkspaceApi> = {
    wsRoots: async () => ok([ROOT]),
    fsStat: async () => ok([{ stat: { isDir: false, size: 1, version: version() }, error: null }]),
    fsOpenText: async () =>
      ok(
        openedTextBody({
          text: state.text,
          meta: {
            encoding: 'UTF-8',
            source: 'utf8',
            bom: false,
            eol: 'crlf',
            finalNewline: true,
            lossy: false,
          },
          version: version(),
          access: 'writable',
        }),
      ),
    fsWriteText: async (_root, _path, written, encoding) => {
      state.asked.push(encoding);
      if (refuse) return { status: 'error', error: { kind: 'refused', code: refuse, message: '' } } as never;
      state.writes.push({ text: written, encoding });
      state.n++;
      return ok(version());
    },
    watchRoot: async () => 1,
    wsUnwatch: async () => ok(null),
  };
  useWorkspace({ ...workspaceBindings, ...api } as WorkspaceApi);
  return state;
}

async function open(path = 'src/main.rs') {
  const store = new FilesStore({ chats: () => [] });
  store.autosave.enabled = false;
  const doc = store.open(tab(path));
  if (!doc) throw new Error('no doc');
  await loadDoc(doc, store);
  return { store, doc, buffer: doc.buffer as Buffer };
}

afterEach(() => void vi.useRealTimers());

describe('line breaks', () => {
  it('are converted as one edit that counts as unsaved, and undone', async () => {
    const state = disk('a\r\nb\nc\r\n');
    const { doc, buffer } = await open();
    expect([doc.eolKind, doc.isDirty]).toEqual(['mixed', false]);
    buffer.setEol('lf');
    expect([doc.eolKind, doc.isDirty]).toEqual(['lf', true]);
    expect(await buffer.save({ explicit: true })).toBe('saved');
    expect([state.writes[0]?.text, doc.isDirty]).toEqual(['a\nb\nc\n', false]);
  });

  it('keep a preview tab, as any edit does, and save themselves where that is on', async () => {
    vi.useFakeTimers();
    const state = disk('a\r\nb\r\n');
    const { store, buffer } = await open();
    store.autosave.enabled = true;
    buffer.setEol('lf');
    await vi.advanceTimersByTimeAsync(1100);
    expect(state.writes.map((w) => w.text)).toEqual(['a\nb\n']);
  });
});

describe('indentation', () => {
  it('is converted over the whole file as one edit', async () => {
    disk('fn a() {\r\n\tif x {\r\n\t\ty\r\n\t}\r\n}\r\n');
    const { doc, buffer } = await open();
    expect(doc.indentation.tabs).toBe(true);
    buffer.convertIndent({ tabs: false, size: 4 });
    expect(doc.indentation).toEqual({ tabs: false, size: 4 });
    expect(serialize(buffer.state)).toBe('fn a() {\r\n    if x {\r\n        y\r\n    }\r\n}\r\n');
    expect(doc.isDirty).toBe(true);
    buffer.convertIndent({ tabs: true, size: 4 });
    expect(serialize(buffer.state)).toBe('fn a() {\r\n\tif x {\r\n\t\ty\r\n\t}\r\n}\r\n');
    expect(doc.isDirty).toBe(false);
  });

  it('that only decides what Tab types changes nothing', async () => {
    disk('a\r\n    b\r\n');
    const { doc, buffer } = await open();
    buffer.setIndent({ tabs: true, size: 4 });
    expect([doc.indentation.tabs, doc.isDirty]).toEqual([true, false]);
  });
});

describe('encoding', () => {
  it('is what the file is saved in from then on', async () => {
    const state = disk('имя\r\n');
    const { doc, buffer } = await open();
    expect(await buffer.saveWith({ encoding: 'windows-1251', bom: false })).toBe('saved');
    expect(doc.meta).toMatchObject({ encoding: 'windows-1251', bom: false });
    buffer.apply({ changes: { from: 0, insert: 'x' }, userEvent: 'input' });
    await buffer.save({ explicit: true });
    expect(state.writes.map((w) => w.encoding.encoding)).toEqual(['windows-1251', 'windows-1251']);
  });

  it('that cannot hold the text is refused: the file keeps its own, the strip the one tried', async () => {
    const state = disk('日本\r\n', 'lossy');
    const { doc, buffer } = await open();
    const tried = { encoding: 'windows-1251', bom: false };
    expect(await buffer.saveWith(tried)).toBe('failed');
    expect(doc.meta?.encoding).toBe('UTF-8');
    expect([doc.saveError, doc.triedEncoding]).toEqual(['lossy', tried]);
    // Try again repeats the Save with, not a save in the file's own encoding.
    expect(await buffer.retrySave({ explicit: true })).toBe('failed');
    expect(state.asked).toEqual([tried, tried]);
    // An edit takes the strip away, and what saves next is in the file's own encoding again.
    buffer.apply({ changes: { from: 0, insert: 'x' }, userEvent: 'input' });
    expect([doc.saveError, doc.triedEncoding]).toEqual([null, null]);
    await buffer.retrySave({ explicit: true });
    expect(state.asked.at(-1)).toMatchObject({ encoding: 'UTF-8' });
  });

  it('that met the read-only attribute is the one Overwrite writes', async () => {
    disk('имя\r\n', 'readOnly');
    const { doc, buffer } = await open();
    const tried = { encoding: 'windows-1251', bom: false };
    expect(await buffer.saveWith(tried)).toBe('readOnly');
    expect([doc.askOverwrite, doc.meta?.encoding, doc.triedEncoding]).toEqual([true, 'UTF-8', tried]);
    // The user types on before choosing: the question and its encoding stay.
    buffer.apply({ changes: { from: 0, insert: 'x' }, userEvent: 'input' });
    expect(doc.triedEncoding).toEqual(tried);
    const writable = disk('имя\r\n');
    expect(await buffer.retrySave({ overwriteReadOnly: true })).toBe('saved');
    expect(writable.writes.map((w) => w.encoding)).toEqual([tried]);
    expect(doc.meta).toMatchObject({ encoding: 'windows-1251', source: 'requested' });
    expect(doc.triedEncoding).toBeNull();
  });
});

describe('language', () => {
  it('is what the name says, and another for this tab', async () => {
    disk('fn a() {}\r\n');
    const { doc, buffer } = await open();
    await vi.waitFor(() => expect(doc.language).toBe('Rust'));
    await buffer.setLanguage('Python');
    expect(doc.language).toBe('Python');
    await buffer.setLanguage(null);
    expect(doc.language).toBeNull();
  });
});

describe('a place', () => {
  it('is shown as a line, or as a part of one that is selected', async () => {
    disk('one\r\ntwo three\r\nfour\r\n');
    const { doc, buffer } = await open();
    buffer.reveal({ line: 2, from: 4, to: 9 });
    const { main } = buffer.state.selection;
    expect(buffer.state.sliceDoc(main.from, main.to)).toBe('three');
    expect(doc.cursor).toMatchObject({ line: 2, selected: 5 });
    buffer.reveal({ line: 99 });
    expect(doc.cursor.line).toBe(4);
    // Columns that do not fit are the line's ends.
    buffer.reveal({ line: 1, from: 2, to: 400 });
    expect(doc.cursor).toMatchObject({ line: 1, selected: 1 });
    expect(doc.isDirty).toBe(false);
    expect(buffer.find('three four')).toBeNull();
    expect(buffer.find('  four ')).toBe(3);
  });
});

describe('a renamed file', () => {
  it('keeps its text and what it waits to save, under the new name, and tells its services', async () => {
    vi.useFakeTimers();
    const state = disk('a\r\n');
    const { store, doc, buffer } = await open('src/notes.txt');
    const renamed = vi.fn();
    const service = { id: 'test', attach: () => undefined, detach: () => undefined, renamed };
    (BUFFER_SERVICES as (typeof service)[]).push(service);
    try {
      store.autosave.enabled = true;
      buffer.apply({ changes: { from: 0, insert: 'x' }, userEvent: 'input' });
      const old = doc.key;
      store.retarget(old, tab('src/notes.rs'));
      expect([store.get(old), store.get(doc.key)]).toEqual([undefined, doc]);
      expect([doc.name, doc.path]).toEqual(['notes.rs', 'C:\\proj\\src\\notes.rs']);
      expect(store.docAt({ base: 'c:\\PROJ', path: 'SRC/notes.rs' })).toBe(doc);
      expect(renamed).toHaveBeenCalledWith(buffer, old);
      await vi.waitFor(() => expect(doc.language).toBe('Rust'));
      await vi.advanceTimersByTimeAsync(1100);
      expect(state.writes.map((w) => w.text)).toEqual(['xa\r\n']);
    } finally {
      (BUFFER_SERVICES as (typeof service)[]).pop();
    }
  });
});
