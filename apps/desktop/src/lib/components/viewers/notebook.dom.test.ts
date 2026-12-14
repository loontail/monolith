// A notebook's HTML output, shown under its cells: the edge over it moves it within its share of
// the viewer's height, the window keeps the share, and a double click forgets it.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FsStat, NotebookPreview, RootInfo } from '$lib/ipc/bindings';
import { layout } from '$lib/stores';
import { PANES } from '$lib/stores/layout.svelte';
import { resetViewerStatus } from '$lib/viewers/files';
import { VIEW_ORIGIN } from '$lib/viewers/frames.svelte';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { $, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import Viewer from './NotebookViewer.svelte';

const NotebookViewer = Viewer as unknown as Component<Record<string, unknown>>;
const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
const ROOT = { id: 'r1', kind: 'project', path: 'C:\\proj', readOnly: false } as unknown as RootInfo;
const STAT = {
  isDir: false,
  kind: 'notebook',
  size: 10,
  mtimeMs: 1,
  version: { size: 10, mtimeMs: 1, tag: 'a', sha256: null },
} as unknown as FsStat;
const NOTEBOOK: NotebookPreview = {
  language: 'python',
  kernel: null,
  cells: [
    {
      kind: 'code',
      source: 'df.head()',
      executionCount: 1,
      outputs: [
        {
          t: 'data',
          executionCount: 1,
          text: 'id',
          markdown: null,
          latex: null,
          image: null,
          svg: null,
          html: '<table><tr><td>1</td></tr></table>',
          json: null,
          blocked: [],
        },
      ],
      attachments: [],
    },
  ],
  notes: [],
} as unknown as NotebookPreview;

/** The viewer is 1000 px high: a share per mille is as many px. */
const TALL = 1000;
const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

beforeEach(() => {
  resetViewerStatus();
  useWorkspace({
    ...workspaceBindings,
    viewerStatus: async () => ok({ available: true, reason: null, origin: VIEW_ORIGIN }),
    previewNotebook: async () => ok(NOTEBOOK),
  } as unknown as WorkspaceApi);
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-notebook-viewer') ? TALL : 0;
    },
  });
});

afterEach(async () => {
  await cleanup();
  if (height) Object.defineProperty(HTMLElement.prototype, 'clientHeight', height);
  layout.setPaneWidth('notebookHtml', null, false);
  resetViewerStatus();
});

async function open(): Promise<HTMLElement> {
  show(NotebookViewer, {
    root: ROOT,
    target: { scope: { kind: 'project', id: 'p1' }, base: 'C:\\proj', path: 'weekly.ipynb' },
    stat: STAT,
  });
  await settle();
  await click('[data-notebook-html]');
  return $('[data-notebook-html-edge]');
}

describe('the HTML output of a notebook', () => {
  it('takes its share of the height, and its edge moves it and keeps where it was left', async () => {
    const edge = await open();
    const pane = $('[data-notebook-html-pane]');
    expect(pane.style.height).toBe(`${PANES.notebookHtml.default / 10}%`);
    expect(edge.getAttribute('aria-label')).toBe('Height of the HTML output');
    expect(edge.getAttribute('aria-valuenow')).toBe(String(PANES.notebookHtml.default));
    edge.focus();
    // The output stands under its edge: up makes it higher.
    await press('ArrowUp');
    expect(layout.paneWidth('notebookHtml')).toBe(PANES.notebookHtml.default + 16);
    expect(pane.style.height).toBe(`${(PANES.notebookHtml.default + 16) / 10}%`);
    await press('End');
    expect(layout.paneWidth('notebookHtml')).toBe(PANES.notebookHtml.max);
    edge.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(layout.paneWidth('notebookHtml')).toBeNull();
    expect(pane.style.height).toBe(`${PANES.notebookHtml.default / 10}%`);
  });
});
