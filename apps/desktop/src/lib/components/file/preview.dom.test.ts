// A file's Preview (files-editor.md 2.11): a visible preview follows a changed file without being
// made anew (its place stays), the same version is not read again, and what the viewer knows of the
// file reaches the popover's facts.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FsStat, RootInfo } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { files } from '$lib/workspace/files';
import { all, cleanup, settle, show } from '../ui/dom';
import FilePreview from './FilePreview.svelte';

/** Its props are an interface, which `show` does not take as a record. */
const Preview = FilePreview as unknown as Component<Record<string, unknown>>;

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
const reads = { stat: 0, pages: 0 };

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
  reads.stat = reads.pages = 0;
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
