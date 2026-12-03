// The viewers keep what they show while the next is read: another entry of an archive picked leaves
// the entry that shows, its row with it, until the next one is read; a workbook's new version leaves
// its sheet until the next one's rows are read.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { PREVIEW_DOCS } from '$lib/dev/mocks/previewDocs';
import type { RootInfo } from '$lib/ipc/bindings';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { $ as one, all, cleanup, click, settle, show } from '../ui/dom';
import ArchiveViewerOf from './ArchiveViewer.svelte';
import DataViewerOf from './DataViewer.svelte';

const ArchiveViewer = ArchiveViewerOf as unknown as Component<Record<string, unknown>>;
const DataViewer = DataViewerOf as unknown as Component<Record<string, unknown>>;

const ROOT = {
  id: 'r1',
  kind: 'project',
  name: 'p1',
  path: 'C:\\src\\p1',
  readOnly: false,
  fileBase: 'http://monolith-fs.localhost/r/t1/',
  thumbBase: 'http://monolith-fs.localhost/t/t1/',
} as RootInfo;
const viewerOf = (path: string) => ({
  root: ROOT,
  target: { scope: { kind: 'project', id: 'p1' }, base: ROOT.path, path },
  stat: { name: path, isDir: false, size: 4096, kind: 'archive', version: { tag: 't1', size: 4096 } },
  viewer: 'archive',
  visible: true,
});

/** The workspace of the mocks, whose answers of `name` wait until `open`. */
function gate(...names: (keyof WorkspaceApi)[]) {
  const now = { ...workspaceBindings, ...PREVIEW_DOCS } as WorkspaceApi;
  const waiting: (() => void)[] = [];
  let shut = false;
  const held =
    (call: (...args: never[]) => Promise<unknown>) =>
    async (...args: never[]) => {
      const answer = await call(...args);
      if (shut) await new Promise<void>((done) => waiting.push(done));
      return answer;
    };
  const over = Object.fromEntries(
    names.map((name) => [name, held(now[name] as unknown as (...args: never[]) => Promise<unknown>)]),
  );
  useWorkspace({ ...now, ...over } as WorkspaceApi);
  return {
    get waiting() {
      return waiting.length;
    },
    shut() {
      shut = true;
    },
    async open() {
      shut = false;
      for (const done of waiting.splice(0)) done();
      await settle();
    },
  };
}

const entryView = () => all('[data-archive-entry-view]').map((v) => v.dataset.archiveEntryView);
const heads = () => all('[data-archive-entry-head]').map((h) => h.textContent?.replace(/\s+/gu, ' ').trim());

afterEach(async () => {
  await cleanup();
  useWorkspace(workspaceBindings);
});

describe('an archive', () => {
  it('keeps the entry that shows, its row too, while another is read, then shows the other', async () => {
    const slow = gate('previewArchiveEntry');
    show(ArchiveViewer, viewerOf('build/release.zip'));
    await settle();
    await click('[data-archive-entry="README.md"]');
    await settle();
    expect(entryView()).toEqual(['markdown']);
    slow.shut();
    await click('[data-archive-entry="Cargo.toml"]');
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    // The README as it was, its row naming it; no spinner is on screen.
    expect(all('[data-handover-view="going"] [data-archive-entry-view="markdown"]')).toHaveLength(1);
    expect(heads()[0]).toContain('README.md');
    expect(all('[data-handover-view="going"] [data-state-view="loading"]')).toHaveLength(0);
    expect(one('[data-archive-pane]').dataset.handover).toBe('pending');
    await slow.open();
    expect([entryView(), heads().length, one('[data-archive-pane]').dataset.handover]).toEqual([
      ['text'],
      1,
      'ready',
    ]);
    expect(heads()[0]).toContain('Cargo.toml');
  });
});

describe('a workbook', () => {
  it('keeps the sheet that shows while a new version is read, then shows the new one', async () => {
    const slow = gate('previewTablePage');
    const props = $state({ ...viewerOf('docs/budget.xlsx'), viewer: 'data' });
    show(DataViewer, props);
    await settle();
    const grid = one('[data-data-viewer] [role="grid"]');
    expect(all('[role="gridcell"]').length).toBeGreaterThan(0);
    slow.shut();
    props.stat = { ...props.stat, version: { tag: 't2', size: 4096 } };
    await settle();
    expect(slow.waiting).toBe(1);
    // The same grid, as it was; no spinner, a busy line over it.
    expect([
      one('[data-data-viewer] [role="grid"]') === grid,
      all('[data-state-view="loading"]').length,
      one('[data-data-viewer] [data-steady]').dataset.steady,
    ]).toEqual([true, 0, 'pending']);
    await slow.open();
    expect([
      one('[data-data-viewer] [role="grid"]') === grid,
      one('[data-data-viewer] [data-steady]').dataset.steady,
    ]).toEqual([false, 'ready']);
  });
});
