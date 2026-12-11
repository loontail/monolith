// The Files panel keeps what it shows while the next is read: text typed in the field leaves the tree
// on screen until the first results come, the next search leaves the results before it, and another
// symbol's references leave the list that shows.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import type { SearchEvent_Serialize } from '$lib/ipc/bindings';
import { useWorkspace, workspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { filesPanel } from '$lib/workspace/filesPanel.svelte';
import { NO_MARKS } from '$lib/workspace/treeMarks';
import { $ as one, all, cleanup, settle, show } from '@monolith/design-system/dom';
import FilesPanelOf from './FilesPanel.svelte';
import ResultListOf from './ResultList.svelte';

const FilesPanel = FilesPanelOf as unknown as Component<Record<string, unknown>>;
const ResultList = ResultListOf as unknown as Component<Record<string, unknown>>;

/** The searches' results wait until `open` lets them through, as a slow disk's. */
function slowSearch() {
  const keys = Object.keys(workspaceBindings) as (keyof WorkspaceApi)[];
  const api = Object.fromEntries(keys.map((k) => [k, workspace[k]])) as unknown as WorkspaceApi;
  const waiting: (() => void)[] = [];
  let shut = true;
  useWorkspace({
    ...api,
    searchRoot: (root, options, overlays, on) =>
      api.searchRoot(root, options, overlays, (e: SearchEvent_Serialize) => {
        if (shut) waiting.push(() => on(e));
        else on(e);
      }),
  });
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

const view = () => one('[data-files-view]').dataset.handover;
/** In the view that gave way to the wait, unseen where it stood. */
const hidden = (selector: string) => all(`[data-handover-view="hidden"] ${selector}`).length;

beforeEach(async () => {
  await installDevMocks('ref');
});

afterEach(async () => {
  filesPanel.find?.clear();
  await cleanup();
  useWorkspace(workspaceBindings);
});

describe('the Files panel', () => {
  it('keeps the tree while the first results are on their way, the field saying it searches', async () => {
    show(FilesPanel, { context: { projectId: ATLAS, chat: null, session: null } });
    await vi.waitFor(() => expect(all('[data-file-tree] [data-file-row]').length).toBeGreaterThan(0));
    await settle();
    const slow = slowSearch();
    const find = filesPanel.find;
    if (!find) throw new Error('no search');
    find.query = 'fn';
    find.edited();
    await vi.waitFor(() => expect(slow.waiting).toBeGreaterThan(0), { timeout: 3000 });
    await settle();
    // Past the moment a view would give way to a spinner, the tree stays as it was: the field's own
    // spinner says the search runs, and no spinner of the panel comes and goes with each key.
    await new Promise((done) => setTimeout(done, 300));
    expect([
      all('[data-file-tree] [data-file-row]').length > 0,
      hidden('[data-file-tree] [data-file-row]'),
      all('[data-files-view] > [data-steady-late]').length,
      all('[data-find-searching]').length,
      view(),
    ]).toEqual([true, 0, 0, 0, 'ready']);
    await slow.open();
    expect([all('[data-file-tree]').length, all('[data-find-file]').length > 0, view()]).toEqual([
      0,
      true,
      'ready',
    ]);
    const before = all('[data-find-file]').map((f) => f.dataset.findFile);
    // Another search (typed, no other view): the results before stay until the next ones come.
    slow.shut();
    find.query = 'struct';
    void find.run();
    await vi.waitFor(() => expect(slow.waiting).toBeGreaterThan(0), { timeout: 3000 });
    await settle();
    expect([
      all('[data-find-file]').map((f) => f.dataset.findFile),
      all('[data-find-searching]').length,
    ]).toEqual([before, 0]);
    await slow.open();
    expect(all('[data-find-file]').map((f) => f.dataset.findFile)).not.toEqual(before);
  });

  it('starts a new search’s results at the top, wherever the last one’s were scrolled', async () => {
    show(FilesPanel, { context: { projectId: ATLAS, chat: null, session: null } });
    await vi.waitFor(() => expect(filesPanel.find).toBeTruthy());
    const find = filesPanel.find;
    if (!find) throw new Error('no search');
    find.query = 'fn';
    void find.run();
    await vi.waitFor(() => expect(find.files.length).toBeGreaterThan(1), { timeout: 3000 });
    await settle();
    const list = () => one('[data-find-results] [role="tree"]');
    // Scrolled down, among rows the next search finds too.
    list().scrollTop = 300;
    list().dispatchEvent(new Event('scroll'));
    await settle();
    expect(list().scrollTop).toBeGreaterThan(0);
    const slow = slowSearch();
    find.query = 'f';
    void find.run();
    await vi.waitFor(() => expect(slow.waiting).toBeGreaterThan(0), { timeout: 3000 });
    await slow.open();
    expect([list().scrollTop, find.scrollTop]).toEqual([0, 0]);
  });

  it('keeps saying the last search found nothing while the next one runs', async () => {
    show(FilesPanel, { context: { projectId: ATLAS, chat: null, session: null } });
    await vi.waitFor(() => expect(filesPanel.find).toBeTruthy());
    const find = filesPanel.find;
    if (!find) throw new Error('no search');
    find.query = 'nothing like this';
    void find.run();
    await vi.waitFor(() => expect(all('[data-find-none]')).toHaveLength(1), { timeout: 3000 });
    const slow = slowSearch();
    find.query = 'nothing like that';
    find.edited();
    await vi.waitFor(() => expect(slow.waiting).toBeGreaterThan(0), { timeout: 3000 });
    await settle();
    expect([all('[data-find-none]').length, all('[data-find-searching]').length]).toEqual([1, 0]);
    await slow.open();
    await vi.waitFor(() => expect(find.status).toBe('done'));
    expect([all('[data-find-none]').length, find.ran?.options.pattern]).toEqual([1, 'nothing like that']);
  });

  it('keeps the references that show for a moment while another symbol’s are looked for, then its wait', async () => {
    const at = (path: string) => ({ scope: { kind: 'project' as const, id: ATLAS }, base: 'C:\\src', path });
    const first = filesPanel.looking('size', () => {});
    show(ResultList, { list: 'references', projectId: ATLAS, marks: NO_MARKS, onback: () => {} });
    await settle();
    expect([all('[data-references]').length, all('[data-state-view="loading"]').length]).toEqual([0, 1]);
    first.found([{ target: at('src/a.rs'), line: 3, columns: [4, 8], text: 'let size = 1;' }]);
    await settle();
    const lines = () => all('[data-reference]').map((r) => r.dataset.reference);
    expect(lines()).toEqual(['3']);
    const next = filesPanel.looking('width', () => {});
    await settle();
    // Laid out as they were, busy; past the moment they give way to a spinner under the next symbol.
    expect([lines(), all('[data-state-view="loading"]:not([data-steady-late])').length]).toEqual([['3'], 0]);
    expect(one('[data-references-steady]').dataset.steady).toBe('pending');
    await vi.waitFor(() => expect(all('[data-references-steady] > [data-steady-late]')).toHaveLength(1));
    expect(one('h2').textContent).toContain('width');
    next.found([{ target: at('src/b.rs'), line: 9, columns: [0, 5], text: 'width' }]);
    await settle();
    expect([lines(), one('[data-references-steady]').dataset.steady]).toEqual([['9'], 'ready']);
    filesPanel.refs = null;
    filesPanel.list = 'tree';
  });
});
