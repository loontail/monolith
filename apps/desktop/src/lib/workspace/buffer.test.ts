// The open-file path without a window (W3-14): load, save with the file's own line breaks
// and encoding, reload on an outside change, the conflict banner's choices, the close guard
// and autosave against an agent's write. The workspace commands are an in-memory fake.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileVersion, RootInfo, TextFile } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/tabs';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import type { ChatLike } from './agents';
import { Autosave } from './autosave';
import { type Buffer, loadDoc } from './editor/buffer';
import { serialize } from './eol';
import { FilesStore } from './store.svelte';

const ROOT: RootInfo = {
  id: 'r1',
  kind: 'project',
  name: 'proj',
  path: 'C:\\proj',
  readOnly: false,
  isFile: false,
  fileBase: '',
  thumbBase: '',
} as RootInfo;

/** One file on a fake disk, with the calls the editor made. */
function disk(text: string) {
  const state = {
    text,
    n: 1,
    writes: [] as { text: string; expected: FileVersion | null; encoding: unknown }[],
  };
  const version = (): FileVersion => ({
    size: state.text.length,
    mtimeMs: state.n,
    tag: `t${state.n}`,
    sha256: `h${state.n}`,
  });
  const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
  const api: Partial<WorkspaceApi> = {
    wsRoots: async () => ok([ROOT]),
    fsStat: async () =>
      ok([{ stat: { isDir: false, size: state.text.length, version: version() }, error: null }]),
    fsAccess: async () => ok('writable'),
    fsOpenText: async () =>
      ok(
        openedTextBody({
          text: state.text,
          meta: {
            encoding: 'windows-1251',
            source: 'guess',
            bom: false,
            eol: 'crlf',
            finalNewline: true,
            lossy: false,
          },
          version: version(),
          access: 'writable',
        } satisfies TextFile & { access: 'writable' }),
      ),
    fsWriteText: async (_root, _path, written, encoding, expected) => {
      if (expected && expected.tag !== version().tag)
        return { status: 'error', error: { kind: 'refused', code: 'conflict', message: '' } } as never;
      state.writes.push({ text: written, expected, encoding });
      state.text = written;
      state.n++;
      return ok(version());
    },
    watchRoot: async () => 1,
    wsUnwatch: async () => ok(null),
  };
  useWorkspace({ ...workspaceBindings, ...api } as WorkspaceApi);
  /** Another program writes the file. */
  const outside = (next: string) => {
    state.text = next;
    state.n++;
  };
  return { state, outside };
}

const TAB: TabRef = {
  id: 'file:c:\\proj|src/main.rs',
  kind: 'file',
  title: 'main.rs',
  target: { scope: { kind: 'project', id: 'p1' }, base: 'C:\\proj', path: 'src/main.rs' },
};

async function open(chats: ChatLike[] = []) {
  const autosave = new Autosave();
  autosave.enabled = false;
  const store = new FilesStore({ chats: () => chats, chatsOf: () => chats }, autosave);
  const doc = store.open(TAB);
  if (!doc) throw new Error('no doc');
  await loadDoc(doc, store);
  return { store, doc, buffer: doc.buffer as Buffer };
}

const MIXED = 'fn a() {}\r\nfn b() {}\nfn c() {}\r\n';

describe('an open file (W3-14)', () => {
  afterEach(() => vi.useRealTimers());

  it('saves with each line’s own break and the file’s encoding, against the version it read', async () => {
    const { state } = disk(MIXED);
    const { doc, buffer } = await open();
    expect(doc.status).toBe('ready');
    expect(doc.eol).toBe('Mixed: CRLF 2, LF 1');
    const line = buffer.state.doc.line(2);
    buffer.apply({ changes: { from: line.from, to: line.to, insert: 'fn bee() {}' }, userEvent: 'input' });
    expect(doc.isDirty).toBe(true);
    expect(await buffer.save()).toBe('saved');
    expect(state.writes[0]?.text).toBe('fn a() {}\r\nfn bee() {}\nfn c() {}\r\n');
    expect(state.writes[0]?.encoding).toEqual({ encoding: 'windows-1251', bom: false });
    expect(state.writes[0]?.expected?.tag).toBe('t1');
    expect(doc.isDirty).toBe(false);
    // Undo back to what is on disk: clean again without a save.
    buffer.apply({ changes: { from: 0, insert: 'x' }, userEvent: 'input' });
    buffer.apply({ changes: { from: 0, to: 1 }, userEvent: 'delete' });
    expect(doc.isDirty).toBe(false);
  });

  it('reloads a clean buffer from disk and keeps the cursor', async () => {
    const { outside } = disk(MIXED);
    const { doc, buffer } = await open();
    buffer.apply({ selection: { anchor: buffer.state.doc.line(3).from + 3 } });
    outside('// added\r\nfn a() {}\r\nfn b() {}\nfn c() {}\r\n');
    await buffer.diskChanged();
    expect(doc.isDirty).toBe(false);
    expect(doc.conflict).toBeNull();
    expect(serialize(buffer.state)).toBe('// added\r\nfn a() {}\r\nfn b() {}\nfn c() {}\r\n');
    const head = buffer.state.selection.main.head;
    expect(buffer.state.doc.lineAt(head).number).toBe(4);
  });

  it('raises a conflict for a dirty buffer and writes only on Keep mine', async () => {
    const { state, outside } = disk(MIXED);
    const { doc, buffer } = await open();
    buffer.apply({ changes: { from: 0, insert: '// mine\r\n' }, userEvent: 'input' });
    outside('// theirs\r\n' + MIXED);
    await buffer.diskChanged();
    expect(doc.conflict).toBe('changed');
    expect(state.writes).toHaveLength(0);
    // A save in this state is refused by the version check and writes nothing.
    expect(await buffer.save()).toBe('conflict');
    expect(state.writes).toHaveLength(0);
    expect(doc.conflict).toBe('changed');
    // Keep mine: the write expects the version the banner showed.
    expect(await buffer.keepMine()).toBe('saved');
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0]?.text.startsWith('// mine\r\n')).toBe(true);
    expect(doc.conflict).toBeNull();
  });

  it('Take disk replaces the buffer, and an undo brings the edits back', async () => {
    const { outside } = disk(MIXED);
    const { doc, buffer } = await open();
    buffer.apply({ changes: { from: 0, insert: '// mine\r\n' }, userEvent: 'input' });
    outside('// theirs\r\n' + MIXED);
    await buffer.diskChanged();
    buffer.takeDisk();
    expect(serialize(buffer.state)).toBe('// theirs\r\n' + MIXED);
    expect(doc.isDirty).toBe(false);
    expect(doc.conflict).toBeNull();
  });

  it('holds a closing tab with unsaved edits that cannot save, and asks', async () => {
    disk(MIXED);
    const running: ChatLike = {
      id: 'c1',
      title: 'chat',
      working: true,
      items: [
        { kind: 'tool', name: 'Edit', phase: 'running', input: { file_path: 'C:\\proj\\src\\main.rs' } },
      ],
      openCards: [],
      edits: [],
    };
    const { store, doc, buffer } = await open([running]);
    buffer.apply({ changes: { from: 0, insert: 'x' }, userEvent: 'input' });
    expect(doc.blocker()).toBe('agent');
    const closed: string[] = [];
    store.closeNow = (ids) => closed.push(...ids);
    expect(store.hold([TAB])).toEqual([TAB.id]);
    await vi.waitFor(() => expect(store.prompt?.tabs).toEqual([TAB]));
    await store.answer('discard');
    expect(closed).toEqual([TAB.id]);
  });

  it('autosaves after the agent’s write is over, and a write it made becomes a conflict', async () => {
    vi.useFakeTimers();
    const { state, outside } = disk(MIXED);
    const running = { phase: 'running' };
    const chats: ChatLike[] = [
      {
        id: 'c1',
        title: 'chat',
        get working() {
          return running.phase === 'running';
        },
        get items() {
          return [
            {
              kind: 'tool',
              name: 'Edit',
              phase: running.phase,
              input: { file_path: 'C:\\proj\\src\\main.rs' },
            },
          ];
        },
        openCards: [],
        edits: [],
      },
    ];
    const autosave = new Autosave();
    const store = new FilesStore({ chats: () => chats, chatsOf: () => chats }, autosave);
    const doc = store.open(TAB);
    if (!doc) throw new Error('no doc');
    await loadDoc(doc, store);
    const buffer = doc.buffer as Buffer;
    buffer.apply({ changes: { from: 0, insert: '// mine\r\n' }, userEvent: 'input' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(state.writes).toHaveLength(0);
    // The agent's Edit lands, then toolCallFinished.
    outside('// agent\r\n' + MIXED);
    running.phase = 'done';
    await vi.advanceTimersByTimeAsync(600);
    expect(state.writes).toHaveLength(0);
    expect(doc.conflict).toBe('changed');
  });
});

describe('before the app quits (AI-4, ADR 0027)', () => {
  async function dirty(chats: ChatLike[] = []) {
    const store = new FilesStore({ chats: () => chats, chatsOf: () => chats }, new Autosave());
    const doc = store.open(TAB);
    if (!doc) throw new Error('no doc');
    await loadDoc(doc, store);
    const buffer = doc.buffer as Buffer;
    buffer.apply({ changes: { from: 0, insert: '// mine\r\n' }, userEvent: 'input' });
    expect(store.unsafe).toBe(1);
    return { store, doc, buffer };
  }

  it('what saves itself is saved at once, not after its idle second', async () => {
    const { state } = disk(MIXED);
    const { store } = await dirty();
    expect(await store.flushForQuit()).toEqual([]);
    expect(store.unsafe).toBe(0);
    expect(state.writes.map((w) => w.text)).toEqual([`// mine\r\n${MIXED}`]);
    expect(await store.flushForQuit()).toEqual([]);
    expect(state.writes).toHaveLength(1);
  });

  it('what may not be written by itself is returned: a conflict, an agent’s file, autosave off', async () => {
    const { state, outside } = disk(MIXED);
    const agent: ChatLike = {
      id: 'c1',
      title: 'chat',
      working: true,
      items: [
        { kind: 'tool', name: 'Edit', phase: 'running', input: { file_path: 'C:\\proj\\src\\main.rs' } },
      ],
      openCards: [],
      edits: [],
    };
    const busy = await dirty([agent]);
    expect(await busy.store.flushForQuit()).toEqual([busy.doc]);
    const off = await dirty();
    off.store.autosave.enabled = false;
    expect(await off.store.flushForQuit()).toEqual([off.doc]);
    const { store, doc, buffer } = await dirty();
    outside('// theirs\r\n' + MIXED);
    await buffer.diskChanged();
    expect(doc.conflict).toBe('changed');
    expect(await store.flushForQuit()).toEqual([doc]);
    // "Save and quit" does not decide a conflict either: nothing is written over theirs.
    expect(await store.saveForQuit([doc])).toEqual([doc]);
    expect(state.writes).toEqual([]);
    expect(state.text.startsWith('// theirs')).toBe(true);
  });

  it('"Save and quit" saves what the user’s own save may write', async () => {
    const { state } = disk(MIXED);
    const { store, doc } = await dirty();
    store.autosave.enabled = false;
    expect(await store.saveForQuit([doc])).toEqual([]);
    expect(doc.isDirty).toBe(false);
    expect(state.writes).toHaveLength(1);
  });

  it('a save that runs already is waited for, but not for ever', async () => {
    disk(MIXED);
    const { store, doc } = await dirty();
    doc.saving = true;
    setTimeout(() => (doc.saving = false), 60);
    expect(await store.flushForQuit()).toEqual([]);
    const slow = await dirty();
    slow.doc.saving = true;
    expect(await slow.store.flushForQuit(120)).toEqual([slow.doc]);
  });
});

describe('fs_open_text’s body (W3-14)', () => {
  it('carries the header and the UTF-8 text, whatever the text holds', async () => {
    const { parseOpenedText } = await import('$lib/workspace');
    const file = {
      text: 'Привет, мир!\r\n日本語 \u{1F600}\n\u0000tail',
      meta: {
        encoding: 'UTF-16LE',
        source: 'bom',
        bom: true,
        eol: 'crlf',
        finalNewline: false,
        lossy: false,
      },
      version: { size: 42, mtimeMs: 7, tag: 't', sha256: 'abc' },
      access: 'viewOnly',
    } as const;
    expect(parseOpenedText(openedTextBody(file))).toEqual(file);
  });
});
