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
import { FilesStore, type FileDoc } from './store.svelte';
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
  /** What the next drafts do (`tooLarge`, `full`), and where the save dialog points (null: cancel). */
  const knobs = { draft: null as string | null, place: '' as string | null };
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
    wsRoots: async () => ok([ROOT]),
    fsStat: async (_root, paths) =>
      ok(
        paths.map((p) =>
          disk.has(p)
            ? { stat: { isDir: false, size: disk.get(p)?.length ?? 0, version: version(p) }, error: null }
            : { stat: null, error: 'notFound' },
        ),
      ),
    fsOpenText: async (_root, path) => {
      const text = disk.get(path);
      if (text === undefined) return fail('notFound');
      const meta = {
        encoding: 'UTF-8',
        source: 'utf8',
        bom: false,
        eol: 'lf',
        finalNewline: true,
        lossy: false,
      };
      return ok(openedTextBody({ text, meta, version: version(path), access: access(path) } as never));
    },
    fsWriteText: async (_root, path, text, _encoding, expected, _overwrite, guardedOk) => {
      if (access(path) === 'guarded' && (!guardedOk || expected === null)) return fail('denied');
      const there = disk.has(path);
      if (expected ? !there || expected.tag !== version(path).tag : there) return fail('conflict');
      write(path, text);
      saved.push({ path, text, guardedOk });
      return ok(version(path));
    },
    wsSaveAs: async (_project, _root, name, text) => {
      if (knobs.place === null) return ok(null);
      if (knobs.place === 'outside') return fail('outside');
      const path = knobs.place || name;
      write(path, text);
      saved.push({ path, text, guardedOk: false });
      return ok({ root: ROOT, path, version: version(path) });
    },
    draftPut: async (put: DraftPut) => {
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
  return { disk, drafts, saved, knobs, outside: write };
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
    expect(layout.tabs.some((t) => t.id === id && t.untitled === undefined)).toBe(true);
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
