// A file's Preview: a visible preview follows a changed file without being
// made anew (its place stays), the same version is not read again, and what the viewer knows of the
// file reaches the popover's facts. A text over the editor's limit, read line by line in Edit,
// follows its file the same way. What cannot be shown says why, and its first action is Show in
// Explorer (named for the system the core was built for).

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppInfo, FsStat, RootInfo } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import { app } from '$lib/stores';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { files } from '$lib/workspace/files';
import { all, cleanup, settle, show } from '@monolith/design-system/dom';
import FileEdit from './FileEdit.svelte';
import FilePreview from './FilePreview.svelte';

/** Its props are an interface, which `show` does not take as a record. */
const Preview = FilePreview as unknown as Component<Record<string, unknown>>;
const Edit = FileEdit as unknown as Component<Record<string, unknown>>;

const ROOT = {
  id: 'r1',
  kind: 'project',
  name: 'proj',
  path: 'C:\\proj',
  readOnly: false,
  isFile: false,
  fileBase: '',
  thumbBase: '',
} as unknown as RootInfo;

let version = 1;
let csv = [['a', '1']];
/** The lines of the large log. */
let log = ['one', 'two', 'three'];
const reads = { stat: 0, pages: 0, index: 0 };

const stat = (): FsStat =>
  ({
    isDir: false,
    kind: 'table',
    mime: 'text/csv',
    size: 10 + version,
    mtimeMs: version,
    version: { size: 10 + version, mtimeMs: version, tag: `v${version}`, sha256: null },
  }) as unknown as FsStat;

const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;

beforeEach(() => {
  version = 1;
  csv = [['a', '1']];
  log = ['one', 'two', 'three'];
  reads.stat = reads.pages = reads.index = 0;
  useWorkspace({
    ...workspaceBindings,
    wsRoots: async () => ok([ROOT]),
    fsStat: async () => {
      reads.stat++;
      return ok([{ stat: stat(), error: null }]);
    },
    fsTablePage: async () => {
      reads.pages++;
      return ok({
        header: ['name', 'n'],
        rows: csv,
        totalRows: csv.length,
        delimiter: ';',
        encoding: 'UTF-8',
        truncated: false,
      });
    },
    fsLineIndex: async () => {
      reads.index++;
      return ok({ lines: log.length, bytes: 30_000_000, longestLine: 5, encoding: 'UTF-8' });
    },
    fsReadLines: async (_root: string, _path: string, start: number, count: number) =>
      ok({ start, lines: log.slice(start, start + count), total: log.length }),
    watchRoot: async () => 1,
    wsUnwatch: async () => ok(null),
  } as unknown as WorkspaceApi);
});

afterEach(async () => {
  await cleanup();
  for (const key of [...files.docs.keys()]) files.docs.delete(key);
});

function open() {
  const target = { scope: { kind: 'project' as const, id: 'p1' }, base: 'C:\\proj', path: 'data.csv' };
  const tab = {
    id: 'file:data',
    kind: 'file',
    title: 'data.csv',
    target,
    mode: 'preview',
  } as unknown as TabRef;
  const doc = files.open(tab);
  if (!doc) throw new Error('no doc');
  show(Preview, { tab, doc, visible: true });
  return doc;
}

async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await settle();
  if (!check()) throw new Error(`timed out waiting for ${what}`);
}

const cells = () => all('[role="gridcell"]').map((c) => c.textContent?.trim());

describe('a preview on screen', () => {
  it('shows a new version in the same viewer, and reads nothing for the same one', async () => {
    const doc = open();
    await until('the table', () => cells().includes('1'));
    const grid = all('[data-grid]')[0];
    expect(reads.pages).toBe(1);

    // The watcher says the file was touched, but it is the same version: nothing is read again.
    doc.touched++;
    await settle();
    expect(reads.stat).toBe(2);
    expect(reads.pages).toBe(1);

    version = 2;
    csv = [['b', '2']];
    doc.touched++;
    await until('the new rows', () => cells().includes('2'));
    // The same grid: the viewer was not made anew, so its scroll stays.
    expect(all('[data-grid]')[0]).toBe(grid);
    expect(reads.pages).toBe(2);
  });

  it('resizes a column from the line of its head, the same through a new version', async () => {
    const doc = open();
    await until('the table', () => cells().includes('1'));
    const head = () => all('[data-grid] [role="columnheader"]')[0];
    const cell = () => all('[data-grid] [role="gridcell"]')[0];
    const line = () => all('[data-grid-resize="0"]')[0];
    const own = head()?.style.width ?? '';
    line()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle();
    const wider = `${Number.parseInt(own, 10) + 16}px`;
    expect([head()?.style.width, cell()?.style.width]).toEqual([wider, wider]);

    version = 2;
    csv = [['b', '2']];
    doc.touched++;
    await until('the new rows', () => cells().includes('2'));
    expect(head()?.style.width).toBe(wider);
    // A double click: its own width again.
    line()?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect([head()?.style.width, cell()?.style.width]).toEqual([own, own]);
  });

  it('hands what it knows to the popover', async () => {
    const doc = open();
    await until('the facts', () => doc.facts.length > 0);
    expect(doc.facts.map((f) => [f.key, f.value])).toEqual([
      ['viewer.fact.rows', '1'],
      ['viewer.fact.columns', '2'],
      ['viewer.fact.delimiter', 'Semicolon'],
      ['viewer.fact.encoding', 'UTF-8'],
    ]);
  });

  it('a hidden one does not look at the disk', async () => {
    const target = { scope: { kind: 'project' as const, id: 'p1' }, base: 'C:\\proj', path: 'data.csv' };
    const tab = { id: 'file:hidden', kind: 'file', title: 'data.csv', target } as unknown as TabRef;
    const doc = files.open(tab);
    if (!doc) throw new Error('no doc');
    show(Preview, { tab, doc, visible: false });
    doc.touched++;
    await settle();
    expect(reads.stat).toBe(0);
    vi.clearAllMocks();
  });
});

describe('a text over the editorâ€™s limit, in Edit', () => {
  function openLog() {
    const target = { scope: { kind: 'project' as const, id: 'p1' }, base: 'C:\\proj', path: 'big.log' };
    const tab = {
      id: 'file:big',
      kind: 'file',
      title: 'big.log',
      target,
      mode: 'edit',
    } as unknown as TabRef;
    const doc = files.open(tab);
    if (!doc) throw new Error('no doc');
    doc.status = 'tooLarge';
    show(Edit, { tab, doc, visible: true });
    return doc;
  }
  const lines = () => all('[data-lines-viewer] [data-line]').map((l) => l.textContent?.trim());

  it('indexes a new version on disk while it shows, and not the same one', async () => {
    const doc = openLog();
    await until('the lines', () => lines().length === 3);
    expect(reads.index).toBe(1);
    // Its lines and encoding are the popover's.
    await until('the facts', () => doc.facts.length > 0);
    expect(doc.facts.map((f) => [f.key, f.value])).toEqual([
      ['viewer.fact.lines', '3'],
      ['viewer.fact.encoding', 'UTF-8'],
    ]);

    // The watcher says the file was touched, but it is the same version: it is not indexed again.
    doc.touched++;
    await settle();
    expect(reads.stat).toBe(2);
    expect(reads.index).toBe(1);

    // The log grew.
    version = 2;
    log = [...log, 'four', 'five'];
    doc.touched++;
    await until('the new lines', () => lines().length === 5);
    expect(reads.index).toBe(2);
    expect(lines().at(-1)).toBe('5 five');
  });
});

describe('a file Monolith cannot show', () => {
  const revealed: [string, string][] = [];
  let failing = false;

  beforeEach(() => {
    revealed.length = 0;
    failing = false;
    app.info = { build: { target: 'x86_64-pc-windows-msvc' } } as unknown as AppInfo;
    useWorkspace({
      ...workspaceBindings,
      wsRoots: async () => ok([ROOT]),
      fsStat: async () => {
        if (failing) return { status: 'error', error: { kind: 'refused', code: 'unavailable', message: '' } };
        return ok([{ stat: { ...stat(), kind: 'archive', mime: 'application/zip' }, error: null }]);
      },
      fsReadRange: async () => ok(new Uint8Array([0x50, 0x4b, 3, 4]).buffer),
      fsReveal: async (root: string, path: string) => {
        revealed.push([root, path]);
        return ok(null);
      },
      watchRoot: async () => 1,
      wsUnwatch: async () => ok(null),
    } as unknown as WorkspaceApi);
  });

  afterEach(() => {
    app.info = null;
  });

  function openModel() {
    const target = {
      scope: { kind: 'project' as const, id: 'p1' },
      base: ROOT.path,
      path: 'cad/bracket.FCStd',
    };
    const tab = {
      id: 'file:fcstd',
      kind: 'file',
      title: 'bracket.FCStd',
      target,
      mode: 'preview',
    } as unknown as TabRef;
    const doc = files.open(tab);
    if (!doc) throw new Error('no doc');
    show(Preview, { tab, doc, visible: true });
    return doc;
  }
  const buttons = () => all('[data-cannot-show] button');
  const labels = () => buttons().map((b) => b.textContent?.trim());

  it('says what it is, offers its bytes first, then Explorer', async () => {
    openModel();
    await until('the block', () => buttons().length > 0);
    // A FreeCAD file is a ZIP inside: a CAD model all the same, not an archive to list.
    expect(all('[data-cad-viewer]')).toHaveLength(1);
    expect(all('[data-cannot-show]')[0]?.textContent).toContain('Monolith cannot draw CAD models');
    expect(all('[data-cannot-show-title]')[0]?.textContent?.trim()).toBe('Can’t open bracket.FCStd');
    expect(labels()).toEqual(['Show bytes', 'Show in Explorer']);
    buttons()[1]?.click();
    await settle();
    expect(revealed).toEqual([['r1', 'cad/bracket.FCStd']]);
    buttons()[0]?.click();
    await until('the bytes', () => all('[data-hex-viewer]').length > 0);
  });

  it('names the file manager of the system the core was built for', async () => {
    app.info = { build: { target: 'aarch64-apple-darwin' } } as unknown as AppInfo;
    openModel();
    await until('the block', () => buttons().length > 0);
    expect(labels()[1]).toBe('Show in Finder');
  });

  it('that could not be read offers Try again, then Explorer', async () => {
    failing = true;
    openModel();
    await until('the block', () => buttons().length > 0);
    expect(all('[data-file-preview="failed"] [data-cannot-show]')).toHaveLength(1);
    expect(labels()).toEqual(['Try again', 'Show in Explorer']);
  });
});
