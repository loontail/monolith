// The viewers keep what they show while the next is read: another entry of an archive picked leaves
// the entry that shows, its row with it, until the next one is read; a workbook's new version leaves
// its sheet until the next one's rows are read; a font's new version leaves its glyphs until the
// next ones are in.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_DOCS } from '$lib/dev/mocks/previewDocs';
import type { RootInfo } from '$lib/ipc/bindings';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { $ as one, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import { GRACE_MS } from '@monolith/design-system/hold.svelte';
import ArchiveViewerOf from './ArchiveViewer.svelte';
import DataViewerOf from './DataViewer.svelte';
import FontViewerOf from './FontViewer.svelte';
import JsonViewerOf from './JsonViewer.svelte';

const ArchiveViewer = ArchiveViewerOf as unknown as Component<Record<string, unknown>>;
const DataViewer = DataViewerOf as unknown as Component<Record<string, unknown>>;
const FontViewer = FontViewerOf as unknown as Component<Record<string, unknown>>;
const JsonViewer = JsonViewerOf as unknown as Component<Record<string, unknown>>;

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
const gate = (...names: (keyof WorkspaceApi)[]) => gateOver({}, ...names);

/** `gate` over the mocks with some commands of the test's own. */
function gateOver(own: Partial<WorkspaceApi>, ...names: (keyof WorkspaceApi)[]) {
  const now = { ...workspaceBindings, ...PREVIEW_DOCS, ...own } as WorkspaceApi;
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
  it('keeps the entry that shows for a moment while another is read, then a spinner, then the other', async () => {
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
    // Past the moment the README gives way, laid out still where it stood, unseen, to one spinner over
    // the pane.
    await vi.waitFor(() => expect(all('[data-archive-pane] > [data-steady-late]')).toHaveLength(1));
    // Seen while the spinner fades in over it, then hidden.
    await vi.waitFor(() =>
      expect(all('[data-handover-view="hidden"] [data-archive-entry-view="markdown"]')).toHaveLength(1),
    );
    expect(heads()[0]).toContain('README.md');
    expect(all('[data-handover-view="hidden"] [data-state-view="loading"]')).toHaveLength(0);
    expect(one('[data-archive-pane]').dataset.handover).toBe('pending');
    await slow.open();
    await vi.waitFor(() =>
      expect([entryView(), heads().length, one('[data-archive-pane]').dataset.handover]).toEqual([
        ['text'],
        1,
        'ready',
      ]),
    );
    expect(heads()[0]).toContain('Cargo.toml');
  });
});

describe('a workbook', () => {
  it('waits with its spinner until its sheets are read: a view switched to it holds what showed', async () => {
    const slow = gate('previewTables');
    slow.shut();
    show(DataViewer, { ...viewerOf('docs/plan.xlsx'), viewer: 'data' });
    await settle();
    expect(slow.waiting).toBe(1);
    expect(all('[data-data-viewer] [data-loading="page"]')).toHaveLength(1);
    await slow.open();
    await vi.waitFor(() => expect(all('[role="gridcell"]').length).toBeGreaterThan(0));
    expect(all('[data-state-view="loading"]')).toHaveLength(0);
  });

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
    await new Promise((done) => setTimeout(done, GRACE_MS + 50));
    // The same grid, as it was, busy: a new version of the same sheet never gives way to a spinner.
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

/** The font loads that wait, by their source. */
const loads = new Map<string, () => void>();

/** A font face whose load waits until told (`loads`). */
class Face {
  constructor(
    readonly family: string,
    readonly source: string,
  ) {}
  load(): Promise<Face> {
    return new Promise((done) => loads.set(this.source, () => done(this)));
  }
}

describe('a font', () => {
  it('keeps the glyphs that show while a new version loads, then gives them way', async () => {
    /** The faces the page holds, by their source. */
    const held = new Set<string>();
    loads.clear();
    vi.stubGlobal('FontFace', Face);
    const fonts = {
      add: (f: Face) => held.add(f.source),
      delete: (f: Face) => held.delete(f.source),
    };
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
    useWorkspace({ ...workspaceBindings, ...PREVIEW_DOCS } as WorkspaceApi);
    const props = $state({ ...viewerOf('fonts/Inter.ttf'), viewer: 'font' });
    show(FontViewer, props);
    await settle();
    const version = (tag: string) => [...loads.keys()].find((s) => s.includes(`v=${tag}`)) ?? '';
    loads.get(version('t1'))?.();
    await settle();
    expect([...held]).toEqual([version('t1')]);
    props.stat = { ...props.stat, version: { tag: 't2', size: 4096 } };
    await settle();
    // The new version loads: the glyphs that show stay in the page meanwhile.
    expect([...held, loads.has(version('t2'))]).toEqual([version('t1'), true]);
    loads.get(version('t2'))?.();
    await settle();
    expect([...held]).toEqual([version('t2')]);
    await cleanup();
    expect(held.size).toBe(0);
    vi.unstubAllGlobals();
  });
});

describe('a JSON tree', () => {
  it('keeps its open nodes on screen while a new version is read, then shows them from it', async () => {
    let text = '{"a": {"b": 1, "c": 2}, "d": [1, 2]}';
    const reads = gateOver(
      { fsReadText: async () => ({ status: 'ok', data: { text, encoding: 'UTF-8' } }) as never },
      'fsReadText',
    );
    const props = $state({ ...viewerOf('conf/app.json'), viewer: 'json' });
    show(JsonViewer, props);
    await vi.waitFor(() => expect(all('[role="treeitem"]').length).toBe(2));
    await click('[role="treeitem"] button');
    const keys = () => all('[role="treeitem"] .text-syn-property').map((k) => k.textContent);
    expect(keys()).toEqual(['a', 'b', 'c', 'd']);
    reads.shut();
    text = '{"a": {"b": 1, "c": 2, "e": 3}, "d": [1, 2]}';
    props.stat = { ...props.stat, version: { tag: 't2', size: 4096 } };
    await settle();
    expect(reads.waiting).toBe(1);
    // The tree as it was, its node open; no spinner.
    expect([keys(), all('[data-state-view="loading"]').length]).toEqual([['a', 'b', 'c', 'd'], 0]);
    // Not a row of it goes on the way to the new one: the open node is read before the tree shows.
    let gone = 0;
    const watch = new MutationObserver((changes) => {
      for (const c of changes)
        gone += [...c.removedNodes].filter(
          (n) =>
            n instanceof Element &&
            (n.matches('[role="treeitem"]') || !!n.querySelector('[role="treeitem"]')),
        ).length;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await reads.open();
    await vi.waitFor(() => expect(keys()).toEqual(['a', 'b', 'c', 'e', 'd']));
    watch.disconnect();
    expect(gone).toBe(0);
  });
});
