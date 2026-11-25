// The open-file path without a window (W3-14): load, save with the file's own line breaks
// and encoding, reload on an outside change, the conflict banner's choices, the close guard
// and autosave against an agent's write. The workspace commands are an in-memory fake.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileVersion, RootInfo, TextFile } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import { QuitStore } from '$lib/quit/store.svelte';
import { notConnected } from '$lib/runtime';
import type { QuitAnswer } from '$lib/runtime/types';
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
    /** Runs before a write reaches the disk (a slow drive, one that is gone). */
    before: async (): Promise<void> => undefined,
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
      await state.before();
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
  projectId: 'p1',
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
  // What a test leaves dirty saves itself a second later, into the disk of the test after it.
  const autosaves: Autosave[] = [];
  afterEach(() => {
    for (const autosave of autosaves.splice(0)) autosave.enabled = false;
  });

  async function dirty(chats: ChatLike[] = []) {
    const autosave = new Autosave();
    autosaves.push(autosave);
    const store = new FilesStore({ chats: () => chats, chatsOf: () => chats }, autosave);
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

  const ms = (n: number) => new Promise<void>((r) => setTimeout(r, n));
  const never = () => new Promise<void>(() => undefined);

  it('a save that runs already is waited for, but not for ever', async () => {
    disk(MIXED);
    const { store, doc } = await dirty();
    doc.saving = true;
    setTimeout(() => (doc.saving = false), 60);
    expect(await store.flushForQuit()).toEqual([]);
    const slow = await dirty();
    slow.doc.saving = true;
    const save = vi.spyOn(slow.doc, 'save');
    expect(await slow.store.flushForQuit(120)).toEqual([slow.doc]);
    // It ends after the question opened: nothing more is saved without the user.
    slow.doc.saving = false;
    await ms(60);
    expect(save).not.toHaveBeenCalled();
  });

  it('what the user types while the files are saved is saved too', async () => {
    const { state } = disk(MIXED);
    const { store, buffer } = await dirty();
    let typed = false;
    state.before = async () => {
      if (typed) return;
      typed = true;
      buffer.apply({ changes: { from: 0, insert: '// and this\r\n' }, userEvent: 'input' });
    };
    expect(await store.flushForQuit()).toEqual([]);
    expect(state.text.startsWith('// and this\r\n// mine')).toBe(true);
    expect(state.writes).toHaveLength(2);
  });

  it('a save that fails in whatever way is left, and the quit is not held up', async () => {
    const { state } = disk(MIXED);
    const { store, doc } = await dirty();
    const save = vi.spyOn(doc, 'save').mockRejectedValue(new Error('broken'));
    expect(await store.flushForQuit(200)).toEqual([doc]);
    save.mockRestore();
    // A drive that is gone: the write does not come back.
    state.before = never;
    const hung = await dirty();
    const started = Date.now();
    expect(await hung.store.flushForQuit(120)).toEqual([hung.doc]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('"Save and quit" waits for the save that runs: it may be all that is needed', async () => {
    const { state } = disk(MIXED);
    const { store, doc } = await dirty();
    state.before = () => ms(150);
    expect(await store.flushForQuit(40)).toEqual([doc]);
    expect(doc.saving).toBe(true);
    expect(await store.saveForQuit([doc])).toEqual([]);
    expect(state.writes).toHaveLength(1);
    expect(doc.isDirty).toBe(false);
  });

  it('"Save and quit" gives up on a save that hangs, and writes nothing after that', async () => {
    const { state } = disk(MIXED);
    // Its own write hangs.
    state.before = never;
    const own = await dirty();
    own.store.autosave.enabled = false;
    expect(await own.store.saveForQuit([own.doc], 80)).toEqual([own.doc]);
    // Another save hangs when it is clicked, and ends only after the user was told.
    const { store, doc, buffer } = await dirty();
    store.autosave.enabled = false;
    let goOn = () => {};
    state.before = () => new Promise<void>((r) => (goOn = r));
    void buffer.save();
    await ms(10);
    buffer.apply({ changes: { from: 0, insert: '// later\r\n' }, userEvent: 'input' });
    expect(await store.saveForQuit([doc], 80)).toEqual([doc]);
    state.before = async () => undefined;
    goOn();
    await ms(150);
    expect(state.writes.map((w) => w.text)).toEqual([`// mine\r\n${MIXED}`]);
    expect(doc.isDirty, 'the later line waits for the user').toBe(true);
    // Every save counts, whatever the others do.
    state.before = never;
    const stuck = await dirty();
    const rejects = await dirty();
    vi.spyOn(rejects.buffer, 'save').mockRejectedValue(new Error('broken'));
    expect(await store.saveForQuit([stuck.doc, rejects.doc], 80)).toEqual([stuck.doc, rejects.doc]);
  });

  it('nothing saves itself while a quit asks, and it does again when the user goes on', async () => {
    vi.useFakeTimers();
    try {
      const { state } = disk(MIXED);
      const { store, doc, buffer } = await dirty();
      const release = store.holdAutosave();
      expect(store.autosave.pending(doc.key), 'its timer is gone').toBe(false);
      buffer.apply({ changes: { from: 0, insert: 'x' }, userEvent: 'input' });
      // The window loses the focus meanwhile.
      store.flushAll();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(state.writes).toEqual([]);
      release();
      release();
      await vi.advanceTimersByTimeAsync(1_500);
      expect(state.writes.map((w) => w.text)).toEqual([`x// mine\r\n${MIXED}`]);
      expect(store.unsafe).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  /** A chat with an open Edit card for the file; the quit closes the card. */
  function editCard(): { chat: ChatLike; close(): void } {
    const card = { open: true };
    const chat = {
      id: 'c1',
      title: 'chat',
      working: true,
      items: [],
      get openCards() {
        const payload = { toolName: 'Edit', toolInput: { file_path: 'C:\\proj\\src\\main.rs' } };
        return card.open ? [{ status: 'open', request: { kind: { type: 'permission' }, payload } }] : [];
      },
      edits: [],
    } as unknown as ChatLike;
    return { chat, close: () => (card.open = false) };
  }

  it('"Don’t save" writes nothing, also when what held the file back ends with the quit', async () => {
    vi.useFakeTimers();
    try {
      const { state } = disk(MIXED);
      const { chat, close } = editCard();
      const { store, doc } = await dirty([chat]);
      expect(doc.blocker()).toBe('agent');
      const said: QuitAnswer[] = [];
      const quit = new QuitStore({
        rt: () => ({
          ...notConnected,
          lifetime: {
            ...notConnected.lifetime,
            answerQuit: async (_request, answer) => {
              said.push(answer);
              // The core interrupts the chat, its card closes, and the app lives on for seconds.
              if (answer.kind === 'quit') setTimeout(close, 100);
              return { status: 'ok', data: { kind: answer.kind === 'quit' ? 'ends' : 'noted' } };
            },
          },
        }),
        files: store,
        failed: () => undefined,
      });
      await quit.requested({ request: 1, sessions: [{ sessionId: 'c1', title: 'chat', busy: ['card'] }] });
      expect(quit.unsaved.map((d) => d.name)).toEqual(['main.rs']);
      await quit.discard();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(doc.blocker(), 'nothing holds it back any more').toBeNull();
      expect(state.writes).toEqual([]);
      expect(state.text).toBe(MIXED);
      expect(said).toEqual([{ kind: 'asking' }, { kind: 'quit', stop: ['c1'] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a file that was deleted under its edits says so', async () => {
    const { unsavedState } = await import('$lib/quit/model');
    disk(MIXED);
    const { doc, buffer } = await dirty();
    useWorkspace({
      ...workspaceBindings,
      wsRoots: async () => ({ status: 'ok', data: [ROOT] }) as never,
      fsStat: async () => ({ status: 'ok', data: [{ stat: null, error: 'notFound' }] }) as never,
    } as unknown as WorkspaceApi);
    await buffer.diskChanged();
    expect(doc.conflict).toBe('deleted');
    expect(unsavedState(doc)).toBe('deleted');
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
