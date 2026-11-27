// Unsaved files, saving and drafts (files-editor.md 2.13, FE-3): edits that do not save themselves
// are kept as drafts and come back after the app was killed; a quit keeps them without asking; a
// guarded file changes only by the user's own save; an unsaved new file saves into its project and
// its tab becomes the file's; what is typed into a conflict view waits in a draft too. The core is an
// in-memory disk and drafts folder that outlive the window, as the real ones outlive a process.

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, DraftPut, FileAccess, FileVersion, RootInfo } from '$lib/ipc/bindings';
import { targetId, type TabRef, type TabTarget, untitledId } from '$lib/layout/strip';
import { layout, notices } from '$lib/stores';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { Autosave } from './autosave';
import { Drafts } from './drafts.svelte';
import { type Buffer, loadDoc } from './editor/buffer';
import { serialize } from './eol';
import { FilesStore, type FileDoc, QUIT_ANSWER_MS } from './store.svelte';
import { fileStrip } from './strips';

const ROOT = {
  id: 'r1',
  kind: 'project',
  name: 'proj',
  path: 'C:\\proj',
  readOnly: false,
  isFile: false,
  fileBase: '',
  thumbBase: '',
} as RootInfo;

/** The core: the files on a disk and the drafts folder. */
function core(files: Record<string, string>) {
  const disk = new Map(Object.entries(files));
  const writes = new Map<string, number>();
  const drafts = new Map<string, Draft>();
  const saved: { path: string; text: string; guardedOk: boolean }[] = [];
  /** The encodings the files were written in, in order. */
  const encodings: string[] = [];
  /**
   * What the next drafts do (`tooLarge`, `full`), where the save dialog points (null: cancel), what
   * a file reads as (an error code, or the encoding its detection tells), whether the project's
   * folder is there, and how long writes, drafts and the save dialog take.
   */
  const knobs = {
    draft: null as string | null,
    place: '' as string | null,
    reads: {} as Record<string, string>,
    detects: {} as Record<string, string>,
    roots: true,
    writeMs: 0,
    draftMs: 0,
    dialogMs: 0,
  };
  const slow = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());
  let ids = 0;
  const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
  const fail = (code: string) =>
    ({ status: 'error' as const, error: { kind: 'refused', code, message: code } }) as never;
  const version = (path: string): FileVersion => {
    const n = writes.get(path) ?? 1;
    return { size: disk.get(path)?.length ?? 0, mtimeMs: n, tag: `t${n}`, sha256: `h${n}` };
  };
  const access = (path: string): FileAccess => (/(^|\/)\.mcp\.json$/u.test(path) ? 'guarded' : 'writable');
  const write = (path: string, text: string) => {
    disk.set(path, text);
    writes.set(path, (writes.get(path) ?? 1) + 1);
  };
  const api: Partial<WorkspaceApi> = {
    wsRoots: async () => ok(knobs.roots ? [ROOT] : []),
    fsStat: async (_root, paths) =>
      ok(
        paths.map((p) =>
          disk.has(p)
            ? { stat: { isDir: false, size: disk.get(p)?.length ?? 0, version: version(p) }, error: null }
            : { stat: null, error: 'notFound' },
        ),
      ),
    fsOpenText: async (_root, path, encoding) => {
      const text = disk.get(path);
      if (text === undefined) return fail('notFound');
      const code = knobs.reads[path];
      if (code) return fail(code);
      const meta = {
        encoding: encoding ?? knobs.detects[path] ?? 'UTF-8',
        source: encoding ? 'requested' : knobs.detects[path] ? 'guess' : 'utf8',
        bom: false,
        eol: 'lf',
        finalNewline: true,
        lossy: false,
      };
      return ok(openedTextBody({ text, meta, version: version(path), access: access(path) } as never));
    },
    fsWriteText: async (_root, path, text, encoding, expected, _overwrite, guardedOk) => {
      await slow(knobs.writeMs);
      if (access(path) === 'guarded' && (!guardedOk || expected === null)) return fail('denied');
      const there = disk.has(path);
      if (expected ? !there || expected.tag !== version(path).tag : there) return fail('conflict');
      write(path, text);
      saved.push({ path, text, guardedOk });
      encodings.push(encoding.encoding);
      return ok(version(path));
    },
    wsSaveAs: async (_project, _root, name, text) => {
      await slow(knobs.dialogMs);
      if (knobs.place === null) return ok(null);
      if (knobs.place === 'outside') return fail('outside');
      const path = knobs.place || name;
      write(path, text);
      saved.push({ path, text, guardedOk: false });
      return ok({ root: ROOT, path, version: version(path) });
    },
    draftPut: async (put: DraftPut) => {
      await slow(knobs.draftMs);
      if (knobs.draft) return fail(knobs.draft);
      if (put.id && !drafts.has(put.id)) return fail('notFound');
      const id = put.id ?? String(++ids).padStart(16, '0');
      const info = { id, savedAt: Date.now(), of: put.of, bytes: put.text.length };
      drafts.set(id, {
        info,
        encoding: put.encoding,
        bom: put.bom,
        baseVersion: put.baseVersion ?? null,
        text: put.text,
      });
      return ok(info);
    },
    draftList: async () => ok([...drafts.values()].map((d) => d.info)),
    draftRead: async (id) => (drafts.has(id) ? ok(drafts.get(id)) : fail('notFound')),
    draftDelete: async (list) => {
      for (const id of list) drafts.delete(id);
      return ok(null);
    },
    watchRoot: async () => 1,
    wsUnwatch: async () => ok(null),
  };
  useWorkspace({ ...workspaceBindings, ...api } as WorkspaceApi);
  return { disk, drafts, saved, encodings, knobs, outside: write };
}

const target = (path: string): TabTarget => ({
  scope: { kind: 'project', id: 'p1' },
  base: 'C:\\proj',
  path,
});
const fileTab = (path: string): TabRef => ({
  id: targetId('file', target(path)),
  kind: 'file',
  title: path,
  projectId: 'p1',
  target: target(path),
});
const untitledTab = (n: number, title = ''): TabRef => ({
  id: untitledId(n),
  kind: 'file',
  title,
  projectId: 'p1',
  untitled: n,
});

/** One run of the window: its open files, their drafts, and its tabs. */
function windowRun(autosaves = true) {
  const tabs: TabRef[] = [];
  const autosave = new Autosave();
  autosave.enabled = autosaves;
  const store = new FilesStore({ chats: () => [] }, autosave);
  const drafts = new Drafts(store, {
    tabs: () => tabs,
    open: (tab) => tabs.push({ ...tab, projectId: tab.projectId ?? null }),
    untitled: (projectId, name) => {
      const n = Math.max(0, ...tabs.map((t) => t.untitled ?? 0)) + 1;
      const tab = untitledTab(n, name);
      tabs.push({ ...tab, projectId });
      return tab;
    },
    knowsChat: () => false,
    load: (doc) => loadDoc(doc, store),
  });
  store.drafts = drafts;
  const stop = drafts.follow();
  const open = async (tab: TabRef): Promise<{ doc: FileDoc; buffer: Buffer }> => {
    tabs.push(tab);
    const doc = store.open(tab);
    if (!doc) throw new Error(`no doc for ${tab.id}`);
    await loadDoc(doc, store);
    return { doc, buffer: doc.buffer as Buffer };
  };
  return { store, drafts, tabs, open, stop, autosave };
}

const type = (buffer: Buffer, text: string, at = 0) =>
  buffer.apply({ changes: { from: at, insert: text }, userEvent: 'input.type' });

/** The effects run, then `ms` pass. */
async function later(ms = 600): Promise<void> {
  flushSync();
  await vi.advanceTimersByTimeAsync(ms);
}

const stripOf = (doc: FileDoc) =>
  fileStrip({
    status: doc.status,
    isDirty: doc.isDirty,
    conflict: doc.conflict,
    deleted: doc.deleted,
    askOverwrite: doc.askOverwrite,
    saveError: doc.saveError,
    restored: doc.draft?.restored ?? false,
    lossy: doc.lossy,
    access: doc.access,
    comparing: false,
    encoding: 'UTF-8',
    tried: null,
    readOnlyRoot: false,
    fileRoot: false,
    defaultApp: false,
    mode: 'edit',
  })?.id ?? null;

/** Every tab's file is read, those that came back elsewhere too. */
async function loaded(w: ReturnType<typeof windowRun>): Promise<void> {
  for (let pass = 0; pass < 4; pass++) await Promise.all(w.tabs.map((t) => w.store.get(t.id)?.loading));
}

const runs: { stop(): void; autosave: Autosave }[] = [];
const run = (autosaves = true) => {
  const w = windowRun(autosaves);
  runs.push(w);
  return w;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const w of runs.splice(0)) {
    w.autosave.enabled = false;
    w.stop();
  }
  vi.useRealTimers();
  layout.forget();
  for (const n of notices.items) notices.dismiss(n.id);
});

describe('drafts', () => {
  it('keep what does not save itself half a second after the last edit, and go once it is saved', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const w = run(false);
    const { doc, buffer } = await w.open(fileTab('a.rs'));
    type(buffer, '// mine\n');
    await later(300);
    type(buffer, '// more\n');
    await later(300);
    expect(c.drafts.size, 'the last edit was 300 ms ago').toBe(0);
    await later(300);
    expect([...c.drafts.values()].map((d) => d.text)).toEqual(['// more\n// mine\nfn a() {}\n']);
    expect(doc.draft?.restored).toBe(false);
    expect(w.drafts.holds(doc)).toBe(true);
    expect(c.saved, 'autosave is off').toEqual([]);
    expect(await buffer.save({ format: true, byUser: true })).toBe('saved');
    await later();
    expect(c.drafts.size).toBe(0);
    expect(doc.draft).toBeNull();
  });

  it('are not written for a file that saves itself', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const w = run(true);
    const { buffer } = await w.open(fileTab('a.rs'));
    type(buffer, '// mine\n');
    await later(3000);
    expect(c.saved.map((s) => s.text)).toEqual(['// mine\nfn a() {}\n']);
    expect(c.drafts.size).toBe(0);
  });

  it('bring an unsaved new file, a file in conflict and a file that does not save itself back after a kill', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n', 'b.rs': 'fn b() {}\n' });
    const one = run(false);
    const u = await one.open(untitledTab(1, 'notes.md'));
    type(u.buffer, '# Notes\n');
    const a = await one.open(fileTab('a.rs'));
    type(a.buffer, '// mine\n');
    const b = await one.open(fileTab('b.rs'));
    type(b.buffer, '// mine too\n');
    c.outside('b.rs', '// theirs\nfn b() {}\n');
    await b.buffer.diskChanged();
    expect(b.doc.conflict).toBe('changed');
    await later();
    expect(c.drafts.size).toBe(3);
    // Killed: nothing is saved, closed or flushed; the next start has none of its tabs.
    one.stop();
    const two = run(false);
    await two.drafts.reopen();
    expect(two.tabs.map((t) => t.id).sort()).toEqual(
      [untitledId(1), fileTab('a.rs').id, fileTab('b.rs').id].sort(),
    );
    await Promise.all(two.tabs.map((t) => two.store.get(t.id)?.loading));
    const doc = (id: string) => two.store.get(id) as FileDoc;
    const text = (id: string) => serialize((doc(id).buffer as Buffer).state);
    // The new file's text, silently (a new text breaks its lines as Windows does).
    expect([text(untitledId(1)), doc(untitledId(1)).name, doc(untitledId(1)).isDirty]).toEqual([
      '# Notes\r\n',
      'notes.md',
      true,
    ]);
    expect(stripOf(doc(untitledId(1)))).toBeNull();
    // The edits over the file as it is, with strip 5; they wait for the user.
    expect([text(fileTab('a.rs').id), stripOf(doc(fileTab('a.rs').id))]).toEqual([
      '// mine\nfn a() {}\n',
      'restored',
    ]);
    expect(doc(fileTab('a.rs').id).blocker()).toBe('restored');
    // The file that changed under the edits is a conflict again, with both texts.
    const theirs = doc(fileTab('b.rs').id);
    expect([text(theirs.key), theirs.conflict, stripOf(theirs)]).toEqual([
      '// mine too\nfn b() {}\n',
      'changed',
      'changed',
    ]);
    expect((theirs.buffer as Buffer).pending?.text).toBe('// theirs\nfn b() {}\n');
    expect(c.saved, 'nothing was written to a file').toEqual([]);
    // Each still holds its draft: a second kill loses nothing either.
    await later();
    expect(c.drafts.size).toBe(3);
    for (const t of two.tabs) expect(two.drafts.holds(doc(t.id)), t.id).toBe(true);
  });

  it('that came back as a conflict stay one at every start until the user decides', async () => {
    const c = core({ 'b.rs': 'fn b() {}\n' });
    const one = run(false);
    const b = await one.open(fileTab('b.rs'));
    type(b.buffer, '// mine\n');
    await later();
    one.stop();
    c.outside('b.rs', '// theirs\nfn b() {}\n');
    const two = run(false);
    const again = await two.open(fileTab('b.rs'));
    expect(again.doc.conflict).toBe('changed');
    // More is typed and the app is killed again, nothing decided.
    type(again.buffer, '// more\n');
    await later();
    expect(
      [...c.drafts.values()].map((d) => d.baseVersion?.tag),
      'the version the edits were made on',
    ).toEqual(['t1']);
    two.stop();
    const three = run(false);
    const third = await three.open(fileTab('b.rs'));
    expect([third.doc.conflict, stripOf(third.doc), serialize(third.buffer.state)]).toEqual([
      'changed',
      'changed',
      '// more\n// mine\nfn b() {}\n',
    ]);
    expect(third.buffer.pending?.text).toBe('// theirs\nfn b() {}\n');
    expect(await third.buffer.save({ format: true, byUser: true }), 'a save does not decide it').toBe(
      'conflict',
    );
    expect(c.disk.get('b.rs')).toBe('// theirs\nfn b() {}\n');
    // Keep mine does: over the text the strip showed.
    expect(await third.buffer.keepMine()).toBe('saved');
    expect(c.disk.get('b.rs')).toBe('// more\n// mine\nfn b() {}\n');
  });

  it('of a file that cannot take them come back as an unsaved new file of its project', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n', 'b.rs': 'fn b() {}\n' });
    const one = run(false);
    const a = await one.open(fileTab('a.rs'));
    type(a.buffer, '// mine\n');
    const b = await one.open(fileTab('b.rs'));
    type(b.buffer, '// mine too\n');
    await later();
    one.stop();
    // An agent made one too large to edit, and the other binary.
    c.knobs.reads = { 'a.rs': 'tooLarge', 'b.rs': 'binary' };
    const two = run(false);
    await two.drafts.reopen();
    await loaded(two);
    const doc = (id: string) => two.store.get(id) as FileDoc;
    expect([doc(fileTab('a.rs').id).status, doc(fileTab('b.rs').id).status]).toEqual(['tooLarge', 'binary']);
    const back = two.tabs.filter((t) => t.untitled !== undefined).map((t) => doc(t.id));
    const text = (d: FileDoc) => serialize((d.buffer as Buffer).state);
    expect(back.map((d) => [d.name, text(d), d.isDirty, d.blocker()]).sort()).toEqual([
      ['a.rs', '// mine\nfn a() {}\n', true, 'untitled'],
      ['b.rs', '// mine too\nfn b() {}\n', true, 'untitled'],
    ]);
    // Their drafts are theirs now; the files' tabs close with nothing to ask or keep.
    expect([...c.drafts.values()].map((d) => [d.info.of.base, d.info.of.untitled !== null])).toEqual([
      [null, true],
      [null, true],
    ]);
    two.store.closed([fileTab('a.rs'), fileTab('b.rs')]);
    await later();
    expect(c.drafts.size).toBe(2);
    two.stop();
    const three = run(false);
    await three.drafts.reopen();
    await loaded(three);
    expect(three.tabs.map((t) => [t.title, t.untitled !== undefined]).sort()).toEqual([
      ['a.rs', true],
      ['b.rs', true],
    ]);
    expect(c.saved).toEqual([]);
  });

  it('of a file whose folder is gone come back as an unsaved new file, once', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const one = run(false);
    const a = await one.open(fileTab('a.rs'));
    type(a.buffer, '// mine\n');
    await later();
    one.stop();
    c.knobs.roots = false;
    const two = run(false);
    const gone = await two.open(fileTab('a.rs'));
    await loaded(two);
    expect(gone.doc.status).toBe('gone');
    const [tab] = two.tabs.filter((t) => t.untitled !== undefined);
    const back = two.store.get(tab?.id ?? '') as FileDoc;
    expect([back.name, serialize((back.buffer as Buffer).state)]).toEqual(['a.rs', '// mine\nfn a() {}\n']);
    // The file's tab shows again: it reads again, and nothing comes back a second time.
    await loadDoc(gone.doc, two.store);
    expect(two.tabs.filter((t) => t.untitled !== undefined)).toHaveLength(1);
    await later();
    expect(c.drafts.size).toBe(1);
  });

  it('of a tab closed while it is read stay for the next start', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const one = run(false);
    const a = await one.open(fileTab('a.rs'));
    type(a.buffer, '// mine\n');
    await later();
    one.stop();
    const two = run(false);
    const tab = fileTab('a.rs');
    two.tabs.push(tab);
    const doc = two.store.open(tab) as FileDoc;
    const loading = loadDoc(doc, two.store);
    two.store.closed([tab]);
    await loading;
    // Nothing is made of it: no buffer, and no claim of the edits nobody saw.
    expect([doc.buffer, doc.draft]).toEqual([null, null]);
    await later();
    expect(c.drafts.size).toBe(1);
    const three = run(false);
    await three.drafts.reopen();
    expect(three.tabs.map((t) => t.id)).toEqual([tab.id]);
  });

  it('follow a rename or move of their file', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const one = run(false);
    const a = await one.open(fileTab('a.rs'));
    type(a.buffer, '// mine\n');
    await later();
    // Files renames it, and its tab follows; the app is killed before anything else is typed.
    c.disk.set('b.rs', c.disk.get('a.rs') ?? '');
    c.disk.delete('a.rs');
    one.store.retarget(fileTab('a.rs').id, fileTab('b.rs'));
    await one.drafts.settled([a.doc]);
    expect([...c.drafts.values()].map((d) => d.info.of.path)).toEqual(['b.rs']);
    one.stop();
    const two = run(false);
    await two.drafts.reopen();
    await loaded(two);
    expect(two.tabs.map((t) => t.id)).toEqual([fileTab('b.rs').id]);
    const doc = two.store.get(fileTab('b.rs').id) as FileDoc;
    expect([serialize((doc.buffer as Buffer).state), stripOf(doc)]).toEqual([
      '// mine\nfn a() {}\n',
      'restored',
    ]);
  });

  it('come back in the encoding the file was read in, also when it changed meanwhile', async () => {
    const c = core({ 'a.txt': 'one\n', 'b.txt': 'two\n' });
    const one = run(false);
    // Both were opened with Reopen with windows-1251; the detection tells UTF-8.
    for (const path of ['a.txt', 'b.txt']) {
      const tab = fileTab(path);
      one.tabs.push(tab);
      const doc = one.store.open(tab) as FileDoc;
      await loadDoc(doc, one.store, 'windows-1251');
      type(doc.buffer as Buffer, 'new ');
    }
    await later();
    expect([...c.drafts.values()].map((d) => d.encoding)).toEqual(['windows-1251', 'windows-1251']);
    one.stop();
    c.outside('b.txt', 'theirs\n');
    const two = run(false);
    const a = await two.open(fileTab('a.txt'));
    const b = await two.open(fileTab('b.txt'));
    expect([a.doc.meta?.encoding, stripOf(a.doc), b.doc.meta?.encoding, stripOf(b.doc)]).toEqual([
      'windows-1251',
      'restored',
      'windows-1251',
      'changed',
    ]);
    expect(await a.buffer.save({ format: true, byUser: true })).toBe('saved');
    expect(await b.buffer.keepMine()).toBe('saved');
    expect(c.encodings).toEqual(['windows-1251', 'windows-1251']);
  });

  it('of a file that changed meanwhile show its disk side in their encoding when its own is a guess', async () => {
    const c = core({ 'a.txt': 'one\n' });
    // The detection guesses windows-1252; the user reopened it with windows-1251.
    c.knobs.detects = { 'a.txt': 'windows-1252' };
    const one = run(false);
    const tab = fileTab('a.txt');
    one.tabs.push(tab);
    const doc = one.store.open(tab) as FileDoc;
    await loadDoc(doc, one.store, 'windows-1251');
    type(doc.buffer as Buffer, 'new ');
    await later();
    one.stop();
    c.outside('a.txt', 'theirs\n');
    const two = run(false);
    const a = await two.open(fileTab('a.txt'));
    expect([stripOf(a.doc), a.buffer.pending?.text, a.buffer.pending?.meta.encoding]).toEqual([
      'changed',
      'theirs\n',
      'windows-1251',
    ]);
    // Use the disk version keeps the encoding the user picked.
    a.buffer.takeDisk();
    expect([a.doc.conflict, a.doc.meta?.encoding]).toEqual([null, 'windows-1251']);
    type(a.buffer, 'more ');
    expect(await a.buffer.save({ format: true, byUser: true })).toBe('saved');
    expect(c.encodings).toEqual(['windows-1251']);
  });

  it('of a file that was deleted meanwhile come back to be saved again', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const one = run(false);
    const a = await one.open(fileTab('a.rs'));
    type(a.buffer, '// mine\n');
    await later();
    one.stop();
    c.disk.delete('a.rs');
    const two = run(false);
    await two.drafts.reopen();
    const doc = two.store.get(fileTab('a.rs').id) as FileDoc;
    await doc.loading;
    expect([doc.status, doc.conflict, stripOf(doc)]).toEqual(['ready', 'deleted', 'deleted']);
    expect(await (doc.buffer as Buffer).keepMine()).toBe('saved');
    expect(c.disk.get('a.rs')).toBe('// mine\nfn a() {}\n');
  });

  it('that the file says already are dropped; Discard goes back to the file as it is', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n', 'b.rs': 'fn b() {}\n' });
    const one = run(false);
    const a = await one.open(fileTab('a.rs'));
    type(a.buffer, '// mine\n');
    const b = await one.open(fileTab('b.rs'));
    type(b.buffer, '// mine\n');
    await later();
    one.stop();
    // Someone saved the same text into a.rs meanwhile.
    c.outside('a.rs', '// mine\nfn a() {}\n');
    const two = run(false);
    const same = await two.open(fileTab('a.rs'));
    expect([same.doc.isDirty, same.doc.draft]).toEqual([false, null]);
    const kept = await two.open(fileTab('b.rs'));
    expect(stripOf(kept.doc)).toBe('restored');
    await kept.buffer.discardRestored();
    expect([serialize(kept.buffer.state), kept.doc.isDirty, stripOf(kept.doc)]).toEqual([
      'fn b() {}\n',
      false,
      null,
    ]);
    await later();
    expect(c.drafts.size).toBe(0);
    expect(c.saved).toEqual([]);
  });

  it('go with a tab that is closed, and one the core lost is written anew', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const w = run(false);
    const { doc, buffer } = await w.open(fileTab('a.rs'));
    type(buffer, 'x');
    await later();
    const first = doc.draft?.id;
    c.drafts.clear();
    type(buffer, 'y');
    await later();
    expect(c.drafts.size).toBe(1);
    expect(doc.draft?.id).not.toBe(first);
    w.store.closed([fileTab('a.rs')]);
    await later();
    expect(c.drafts.size).toBe(0);
  });
});

describe('a quit', () => {
  it('saves what saves itself, keeps the rest as drafts, and has nothing to ask', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n', 'b.rs': 'fn b() {}\n' });
    const w = run(true);
    const a = await w.open(fileTab('a.rs'));
    type(a.buffer, '// saved\n');
    const b = await w.open(fileTab('b.rs'));
    type(b.buffer, '// kept\n');
    c.outside('b.rs', '// theirs\nfn b() {}\n');
    await b.buffer.diskChanged();
    const u = await w.open(untitledTab(1));
    type(u.buffer, 'notes');
    expect(w.store.unsafe, 'a quit would keep all of it').toBe(0);
    expect(await w.store.flushForQuit()).toEqual([]);
    expect(c.saved.map((s) => s.path)).toEqual(['a.rs']);
    expect([...c.drafts.values()].map((d) => d.text).sort()).toEqual(['// kept\nfn b() {}\n', 'notes']);
  });

  it('answers the core in time: what is not on disk by then is listed', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const w = run(true);
    const a = await w.open(fileTab('a.rs'));
    type(a.buffer, '// saved slowly\n');
    const u = await w.open(untitledTab(1));
    type(u.buffer, 'notes');
    // The core sees nothing unsaved, so it ends the quit after 3 s without an answer.
    expect(w.store.unsafe).toBe(0);
    c.knobs.writeMs = 10_000;
    c.knobs.draftMs = 10_000;
    let left: FileDoc[] | null = null;
    void w.store.flushForQuit().then((docs) => (left = docs));
    await vi.advanceTimersByTimeAsync(QUIT_ANSWER_MS);
    expect(QUIT_ANSWER_MS).toBeLessThan(3000);
    expect(left).toEqual([a.doc, u.doc]);
  });

  it('lists what no draft can keep', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    c.knobs.draft = 'tooLarge';
    const w = run(false);
    const { doc, buffer } = await w.open(fileTab('a.rs'));
    type(buffer, 'x');
    await later();
    expect(w.store.unsafe).toBe(1);
    expect(await w.store.flushForQuit()).toEqual([doc]);
  });
});

describe('what is typed into a conflict view (git.md 2.10)', () => {
  const VERSION: FileVersion = { size: 44, mtimeMs: 1, tag: 't1', sha256: 'h1' };
  const FILE = '<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> side\n';
  const place = { project: 'p1', folder: 'C:\\proj', path: 'src/a.rs' };
  const typed = (text: string) => ({ text, version: VERSION, encoding: { encoding: 'UTF-8', bom: false } });

  it('is a draft half a second after the last change, back in the next run over the same version', async () => {
    const c = core({});
    const one = run();
    one.drafts.conflicts.keep(place, typed('mine\n'), FILE);
    await later(300);
    expect(c.drafts.size, 'the last change was 300 ms ago').toBe(0);
    await later(300);
    const [draft] = [...c.drafts.values()];
    expect([draft?.text, draft?.info.of.merge, draft?.info.of.base, draft?.info.of.path]).toEqual([
      'mine\n',
      true,
      'C:\\proj',
      'src/a.rs',
    ]);
    expect(draft?.baseVersion).toEqual(VERSION);
    // Killed: the next start opens no tab for it, and the view of the file finds it.
    one.stop();
    const two = run();
    await two.drafts.reopen();
    expect(two.tabs).toEqual([]);
    expect(await two.drafts.conflicts.find(place, VERSION)).toBe('mine\n');
    // The file changed before the view came again: last time's text goes.
    two.stop();
    const three = run();
    expect(await three.drafts.conflicts.find(place, { ...VERSION, mtimeMs: 2 })).toBeNull();
    expect(c.drafts.size).toBe(0);
  });

  it('goes once it is the file again, or the file is marked resolved', async () => {
    const c = core({});
    const w = run();
    w.drafts.conflicts.keep(place, typed('mine\n'), FILE);
    await later();
    expect(c.drafts.size).toBe(1);
    w.drafts.conflicts.keep(place, typed(FILE), FILE);
    await later();
    expect(c.drafts.size).toBe(0);
    expect(await w.drafts.conflicts.find(place, VERSION)).toBeNull();
    w.drafts.conflicts.keep(place, typed('theirs\n'), FILE);
    await later();
    expect(c.drafts.size).toBe(1);
    w.drafts.conflicts.drop(place);
    await w.drafts.settled([]);
    expect(c.drafts.size).toBe(0);
    expect(await w.drafts.conflicts.find(place, VERSION)).toBeNull();
  });

  it('is written at once by a quit; of a checkout no project lists, it is kept for the run', async () => {
    const c = core({});
    const w = run();
    w.drafts.conflicts.keep(place, typed('mine\n'), FILE);
    const elsewhere = { project: null, folder: 'D:\\other', path: 'b.rs' };
    w.drafts.conflicts.keep(elsewhere, typed('ours\n'), FILE);
    expect(await w.store.flushForQuit()).toEqual([]);
    expect([...c.drafts.values()].map((d) => d.text)).toEqual(['mine\n']);
    expect(await w.drafts.conflicts.find(elsewhere, VERSION)).toBe('ours\n');
  });
});

describe('closing a tab', () => {
  it('with autosave off asks, and Save writes', async () => {
    const c = core({ 'a.rs': 'fn a() {}\n' });
    const w = run(false);
    const { doc, buffer } = await w.open(fileTab('a.rs'));
    type(buffer, 'x');
    const closed: string[] = [];
    w.store.closeNow = (ids) => closed.push(...ids);
    expect(w.store.hold([fileTab('a.rs')])).toEqual([doc.key]);
    await later(0);
    expect([w.store.prompt?.docs, c.saved]).toEqual([[doc], []]);
    await w.store.answer('save');
    expect([closed, c.saved.map((s) => s.text)]).toEqual([[doc.key], ['xfn a() {}\n']]);
  });

  it('of an unsaved new file with text asks; an empty one closes', async () => {
    core({});
    const w = run(true);
    const empty = await w.open(untitledTab(1));
    expect(w.store.hold([untitledTab(1)])).toEqual([]);
    expect(empty.doc.isDirty).toBe(false);
    const full = await w.open(untitledTab(2));
    type(full.buffer, 'notes');
    expect(w.store.hold([untitledTab(2)])).toEqual([untitledId(2)]);
    await later(0);
    expect(w.store.prompt?.docs).toEqual([full.doc]);
  });
});

describe('a guarded file', () => {
  it('is written only by the user’s own save; autosave and a quit keep its edits as a draft', async () => {
    const c = core({ '.mcp.json': '{}\n' });
    const w = run(true);
    const { doc, buffer } = await w.open(fileTab('.mcp.json'));
    expect([doc.access, doc.writable, stripOf(doc)]).toEqual(['guarded', true, 'guarded']);
    type(buffer, ' ');
    await later(3000);
    expect(c.saved).toEqual([]);
    expect(doc.blocker()).toBe('guarded');
    expect(c.drafts.size).toBe(1);
    expect(await w.store.flushForQuit()).toEqual([]);
    expect(await buffer.save()).toBe('skipped');
    expect(c.saved).toEqual([]);
    expect(await buffer.save({ format: true, byUser: true })).toBe('saved');
    expect(c.saved).toEqual([{ path: '.mcp.json', text: ' {}\n', guardedOk: true }]);
    await later();
    expect(c.drafts.size).toBe(0);
  });
});

describe('an unsaved new file', () => {
  async function untitled(name = '') {
    const c = core({});
    layout.openUntitled('p1', name);
    const tab = layout.tabs.find((t) => t.untitled !== undefined) as TabRef;
    const w = run(true);
    const { doc, buffer } = await w.open(tab);
    return { c, w, tab, doc, buffer };
  }

  it('never saves itself, and saves into its project on the user’s save: its tab is the file’s then', async () => {
    const { c, w, tab, doc, buffer } = await untitled('notes.md');
    expect([doc.name, doc.path, doc.blocker()]).toEqual(['notes.md', '', 'untitled']);
    type(buffer, '# Notes\n');
    await later(3000);
    expect(c.saved).toEqual([]);
    expect(await buffer.save()).toBe('skipped');
    expect(await buffer.save({ format: true, byUser: true })).toBe('saved');
    // The suggested name, in the project's folder; breaks as Windows writes them in a new file.
    expect(c.saved).toEqual([{ path: 'notes.md', text: '# Notes\r\n', guardedOk: false }]);
    const id = fileTab('notes.md').id;
    expect([doc.key, doc.untitled, doc.isDirty, doc.root?.id, doc.target.path]).toEqual([
      id,
      null,
      false,
      'r1',
      'notes.md',
    ]);
    expect(w.store.get(id)).toBe(doc);
    expect(w.store.get(tab.id)).toBeUndefined();
    // In Edit still, though a Markdown file opens in Preview.
    expect(layout.tabs.filter((t) => t.id === id).map((t) => [t.untitled, t.mode])).toEqual([
      [undefined, 'edit'],
    ]);
    // It is a file like any other now: the next edit saves itself.
    type(buffer, 'more ');
    await later(3000);
    expect(c.saved.at(-1)?.text).toBe('more # Notes\r\n');
  });

  it('that is closed and saved from the question closes as the file it became', async () => {
    const { c, w, tab, doc, buffer } = await untitled('notes.md');
    type(buffer, 'notes');
    const closed: string[] = [];
    w.store.closeNow = (ids) => closed.push(...ids);
    expect(w.store.hold([tab])).toEqual([tab.id]);
    await later(0);
    await w.store.answer('save');
    expect([c.disk.get('notes.md'), closed]).toEqual(['notes', [fileTab('notes.md').id]]);
    expect(doc.key).toBe(fileTab('notes.md').id);
  });

  it('is not being saved while its dialog waits for the user, and opens no second one', async () => {
    const { c, doc, buffer } = await untitled('notes.md');
    type(buffer, 'notes');
    c.knobs.dialogMs = 5000;
    const first = buffer.save({ format: true, byUser: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(doc.saving, 'the header says Saving after 400 ms of it').toBe(false);
    expect(await buffer.save({ format: true, byUser: true })).toBe('skipped');
    await vi.advanceTimersByTimeAsync(5000);
    expect(await first).toBe('saved');
    expect(c.saved.map((s) => s.path)).toEqual(['notes.md']);
  });

  it('keeps its text when the place is outside the project, or the dialog is cancelled', async () => {
    const { c, doc, buffer } = await untitled();
    type(buffer, 'notes');
    c.knobs.place = 'outside';
    expect(await buffer.save({ format: true, byUser: true })).toBe('failed');
    expect(notices.items.map((n) => n.text)).toContain('Choose a place in the project.');
    c.knobs.place = null;
    expect(await buffer.save({ format: true, byUser: true })).toBe('skipped');
    expect([doc.untitled, doc.isDirty, serialize(buffer.state), doc.saveError]).toEqual([
      1,
      true,
      'notes',
      null,
    ]);
    expect(c.saved).toEqual([]);
  });
});
