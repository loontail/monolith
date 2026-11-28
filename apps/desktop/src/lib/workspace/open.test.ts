// Opening a file: one tab per file, what it shows, where its text goes to, the
// browser for a page; and that a tab which leaves lets go of everything its file held.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FsStat, RootInfo } from '$lib/ipc/bindings';
import { CHAT_TAB, MAX_TABS, targetId, type TabTarget } from '$lib/layout/strip';
import { app, browser, layout } from '$lib/stores';
import { chat, project } from '$lib/testing';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { editorFocus } from './editorFocus.svelte';
import { loadDoc } from './editor/buffer';
import { BUFFER_SERVICES } from './editor/services';
import { files } from './files';
import type { Resolved } from './links';
import { jumps, nameOf, openFile, openPicked, openResolved } from './open';
import { recentFiles } from './quickOpen';

const target = (path: string, base = 'C:\\src\\p1'): TabTarget => ({
  scope: { kind: 'project', id: 'p1' },
  base,
  path,
});
const idOf = (path: string) => targetId('file', target(path));
const ROOT = { id: 'r1', kind: 'project', name: 'p1', path: 'C:\\src\\p1', readOnly: false } as RootInfo;

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
  });
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat('c1', 'p1')];
});
afterEach(() => {
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  editorFocus.drop();
  app.projects = [];
  app.sessions = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a file', () => {
  it('opens once: the same one, in any case, is activated and shows what was asked for', () => {
    expect(openFile(target('src/main.rs'), null)).toBe(idOf('src/main.rs'));
    expect(layout.active).toMatchObject({ mode: 'edit', preview: true, title: 'main.rs', projectId: 'p1' });
    openFile(target('README.md'), null, { keep: true });
    openFile(target('SRC/Main.rs', 'c:\\SRC\\p1'), null, { mode: 'diff' });
    expect(layout.active).toMatchObject({ id: idOf('src/main.rs'), mode: 'diff' });
    expect(layout.tabs.filter((t) => t.kind === 'file')).toHaveLength(2);
    // Opened again without a wish it shows what it showed; with a line its text.
    layout.activate(idOf('README.md'));
    openFile(target('src/main.rs'), null);
    expect(layout.active).toMatchObject({ id: idOf('src/main.rs'), mode: 'diff' });
    openFile(target('src/main.rs'), null, { line: 7 });
    expect(layout.active).toMatchObject({ mode: 'edit', reveal: { line: 7 } });
  });

  it('stays in Blame, the editor with who wrote each line, for a jump into its text or the editor', () => {
    openFile(target('src/main.rs'), null, { mode: 'blame', keep: true });
    openFile(target('src/main.rs'), null, { line: 7 });
    expect(layout.active).toMatchObject({ mode: 'blame', reveal: { line: 7 } });
    openFile(target('src/main.rs'), null, { mode: 'edit', line: 9 });
    expect(layout.active).toMatchObject({ mode: 'blame', reveal: { line: 9 } });
    openFile(target('src/main.rs'), null, { mode: 'edit', background: true });
    expect(layout.active).toMatchObject({ mode: 'blame' });
    // Edit picked as such.
    openFile(target('src/main.rs'), null, { mode: 'edit', exact: true });
    expect(layout.active).toMatchObject({ mode: 'edit' });
  });

  it('is asked for the same place again', () => {
    openFile(target('src/main.rs'), null, { line: 7 });
    const first = layout.active.reveal?.n ?? 0;
    openFile(target('src/main.rs'), null, { line: 7 });
    expect(layout.active.reveal?.n).toBeGreaterThan(first);
    openFile(target('src/main.rs'), null, { line: 7, columns: [4, 9] });
    expect(layout.active.reveal).toMatchObject({ line: 7, from: 4, to: 9 });
    openFile(target('src/main.rs'), null, { find: 'fn main' });
    expect(layout.active.reveal).toMatchObject({ line: null, find: 'fn main' });
    // A line is enough.
    openFile(target('src/main.rs'), null, { find: 'fn main', line: 3 });
    expect(layout.active.reveal?.find).toBeUndefined();
  });

  it('that is not text keeps its preview, whatever line is named', () => {
    openFile(target('docs/chart.png'), null, { line: 3 });
    expect(layout.active).toMatchObject({ mode: 'preview' });
  });

  it('takes the focus when it is kept, and leaves it to a list that previews', () => {
    openFile(target('a.rs'), null);
    expect(editorFocus.take(idOf('a.rs'))).toBe(false);
    openFile(target('a.rs'), null, { keep: true });
    expect(editorFocus.take(idOf('b.rs'))).toBe(false);
    expect(editorFocus.take(idOf('a.rs'))).toBe(true);
    // Once.
    expect(editorFocus.take(idOf('a.rs'))).toBe(false);
    openFile(target('b.rs'), null, { keep: true, focus: 'none' });
    openFile(target('c.rs'), null, { keep: true, background: true });
    expect([editorFocus.take(idOf('b.rs')), editorFocus.take(idOf('c.rs'))]).toEqual([false, false]);
    expect(layout.active.id).toBe(idOf('b.rs'));
  });

  it('is among the project’s recent ones once it is kept, whatever it shows', () => {
    openFile(target('a.rs'), null);
    expect(recentFiles('p1')).toEqual([]);
    openFile(target('docs/chart.png'), null, { keep: true });
    openFile(target('a.rs'), null, { keep: true });
    expect(recentFiles('p1').map((f) => f.path)).toEqual(['a.rs', 'docs/chart.png']);
  });

  it('is named by its own last part, also when it was picked', () => {
    expect(nameOf(target('src/a.rs'))).toBe('a.rs');
    expect(nameOf(target('', 'D:\\notes\\todo.txt'))).toBe('todo.txt');
  });

  it('that was picked opens anew where its tab of an earlier run said it was gone', async () => {
    const licences = {
      id: 'r9',
      kind: 'pick',
      name: 'THIRD-PARTY.txt',
      path: 'C:\\Program Files\\Monolith\\THIRD-PARTY.txt',
      readOnly: true,
      isFile: true,
      fileBase: '',
      thumbBase: '',
    } as RootInfo;
    // The tab came back with the layout, before its root was there.
    const id = openFile(target('', licences.path), null, { keep: true }) ?? '';
    const stale = files.open(layout.active);
    if (!stale) throw new Error('no doc');
    stale.status = 'gone';
    await openPicked(licences, 'p1');
    const fresh = files.open(layout.active);
    expect(layout.active.id).toBe(id);
    expect(layout.tabs.filter((t) => t.id === id)).toHaveLength(1);
    expect(fresh).not.toBe(stale);
    expect(fresh?.status).toBe('loading');
    // A tab that shows the file stays as it is.
    await openPicked(licences, 'p1');
    expect(files.open(layout.active)).toBe(fresh);
  });
});

describe('a page', () => {
  const page = () => vi.spyOn(browser, 'openFile').mockReturnValue('browser:x');
  const available = (tabs: boolean | null) => {
    browser.status = tabs === null ? null : ({ capabilities: { tabs } } as typeof browser.status);
  };
  afterEach(() => available(null));

  it('opens in the browser, offline, and its source at a line or when asked for', () => {
    const opened = page();
    for (const known of [true, null]) {
      available(known);
      expect(openFile(target('docs/report.html'), null, { keep: true })).toBeNull();
    }
    expect(opened).toHaveBeenCalledTimes(2);
    expect(opened).toHaveBeenCalledWith(target('docs/report.html'), 'report.html');
    openFile(target('docs/report.html'), null, { line: 4 });
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit', reveal: { line: 4 } });
    openFile(target('docs/other.html'), null, { mode: 'edit' });
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit', title: 'other.html' });
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it('shows its static view where the browser cannot', () => {
    const opened = page();
    available(false);
    openFile(target('docs/report.html'), null);
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'preview' });
    expect(opened).not.toHaveBeenCalled();
  });

  it('a chat links to is its source', () => {
    const opened = page();
    const resolved = (path: string, isDir = false): Resolved => ({
      target: target(path),
      isDir,
      display: path,
      root: ROOT,
      stat: { kind: 'code', size: 1 } as FsStat,
    });
    openResolved(resolved('docs/report.html'), null);
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit' });
    expect(opened).not.toHaveBeenCalled();
    const before = layout.tabs.length;
    openResolved(resolved('docs', true), null);
    expect(layout.tabs).toHaveLength(before);
    openResolved(resolved('src/main.rs'), null, { mode: 'diff', keep: true });
    expect(layout.active).toMatchObject({ mode: 'diff', preview: false });
  });
});

/** Files on a fake disk, and who watches it. */
function disk() {
  const watched = new Set<number>();
  let next = 1;
  const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
  const api: Partial<WorkspaceApi> = {
    wsRoots: async () => ok([ROOT]),
    fsStat: async (_root, paths) =>
      ok(paths.map(() => ({ stat: { isDir: false, size: 1, version: { tag: 't' } }, error: null }))),
    fsOpenText: async () =>
      ok(
        openedTextBody({
          text: 'fn main() {}\n'.repeat(400),
          meta: {
            encoding: 'UTF-8',
            source: 'utf8',
            bom: false,
            eol: 'lf',
            finalNewline: true,
            lossy: false,
          },
          version: { size: 1, mtimeMs: 1, tag: 't', sha256: null },
          access: 'writable',
        }),
      ),
    watchRoot: async () => {
      watched.add(next);
      return next++;
    },
    wsUnwatch: async (id) => {
      watched.delete(id);
      return ok(null);
    },
  };
  useWorkspace({ ...workspaceBindings, ...api } as WorkspaceApi);
  return { watched };
}

async function load(path: string) {
  const id = openFile(target(path), null, { mode: 'edit' }) ?? '';
  const doc = files.open(layout.active);
  if (!doc) throw new Error('no doc');
  await loadDoc(doc, files);
  return { id, doc };
}

describe('a tab that leaves', () => {
  let detached: string[];
  const service = {
    id: 'test',
    attach: () => undefined,
    detach: (b: { doc: { key: string } }) => void detached.push(b.doc.key),
  };
  beforeEach(() => {
    detached = [];
    (BUFFER_SERVICES as unknown as (typeof service)[]).push(service);
  });
  afterEach(() => void (BUFFER_SERVICES as unknown as (typeof service)[]).pop());

  it('as a replaced preview lets go of its text, its watch and its language server', async () => {
    const { watched } = disk();
    const a = await load('a.rs');
    expect([files.get(a.id), watched.size]).toEqual([a.doc, 1]);
    openFile(target('docs/chart.png'), null);
    expect(layout.tabs.some((t) => t.id === a.id)).toBe(false);
    expect([files.get(a.id), a.doc.buffer]).toEqual([undefined, null]);
    expect(detached).toEqual([a.id]);
    await vi.waitFor(() => expect(watched.size).toBe(0));
  });

  it('as the 61st lets go of it too', async () => {
    disk();
    const a = await load('a.rs');
    layout.keep(a.id);
    for (let n = 0; n < MAX_TABS; n++) openFile(target(`${n}.rs`), null, { keep: true });
    expect(layout.tabs.some((t) => t.id === a.id)).toBe(false);
    expect(files.get(a.id)).toBeUndefined();
    expect(detached).toEqual([a.id]);
  });

  it('never does with unsaved edits: the preview is kept, the new one comes beside it', async () => {
    disk();
    const a = await load('a.rs');
    // An edit keeps a preview by itself; one that did not (a lost event) is not lost either.
    a.doc.isDirty = true;
    expect(layout.active.preview).toBe(true);
    openFile(target('b.rs'), null);
    expect(layout.tabs.find((t) => t.id === a.id)?.preview).toBe(false);
    expect(files.get(a.id)).toBe(a.doc);
    expect(detached).toEqual([]);
    a.doc.isDirty = false;
  });

  it('is none that only gets another name', async () => {
    disk();
    const a = await load('a.rs');
    const next = { ...layout.active, id: idOf('b.rs'), title: 'b.rs', target: target('b.rs') };
    layout.retarget(a.id, next);
    files.retarget(a.id, next);
    expect(files.get(idOf('b.rs'))).toBe(a.doc);
    expect(a.doc.buffer).not.toBeNull();
    expect(detached).toEqual([]);
  });
});

describe('back and forward', () => {
  it('lead through the places that were opened at a line', async () => {
    disk();
    layout.showChat('c1', 'p1');
    const a = await load('a.rs');
    layout.keep(a.id);
    (a.doc.buffer as unknown as { reveal(at: { line: number }): void }).reveal({ line: 10 });
    openFile(target('b.rs'), null, { line: 200, keep: true });
    expect(layout.active.id).toBe(idOf('b.rs'));
    jumps.back();
    expect(layout.active).toMatchObject({ id: a.id, mode: 'edit', reveal: { line: 10 } });
    expect(editorFocus.take(a.id)).toBe(true);
    jumps.forward();
    expect(layout.active).toMatchObject({ id: idOf('b.rs'), reveal: { line: 200 } });
    // In the background nothing is left.
    const size = jumps.size;
    openFile(target('c.rs'), null, { line: 5, background: true });
    expect(jumps.size).toBe(size);
    layout.activate(CHAT_TAB);
  });
});
