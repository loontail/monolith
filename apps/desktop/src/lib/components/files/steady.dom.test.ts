// The Files panel keeps what it shows while the next is read: text typed in the field leaves the tree
// on screen until the first results come, and the next search leaves the results before it.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import type { SearchEvent_Serialize } from '$lib/ipc/bindings';
import { useWorkspace, workspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { filesPanel } from '$lib/workspace/filesPanel.svelte';
import { $ as one, all, cleanup, settle, show } from '../ui/dom';
import FilesPanelOf from './FilesPanel.svelte';

const FilesPanel = FilesPanelOf as unknown as Component<Record<string, unknown>>;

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
const going = (selector: string) => all(`[data-handover-view="going"] ${selector}`).length;

beforeEach(async () => {
  await installDevMocks('ref');
});

afterEach(async () => {
  filesPanel.find?.clear();
  await cleanup();
  useWorkspace(workspaceBindings);
});

describe('the Files panel', () => {
  it('keeps the tree while the first results are on their way, and the results while the next are', async () => {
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
    // The tree as it was, over the results that wait; no spinner on screen.
    expect([
      going('[data-file-tree] [data-file-row]') > 0,
      going('[data-state-view="loading"]'),
      view(),
    ]).toEqual([true, 0, 'pending']);
    await slow.open();
    expect([all('[data-file-tree]').length, all('[data-find-file]').length > 0, view()]).toEqual([
      0,
      true,
      'ready',
    ]);
    const before = all('[data-find-file]').map((f) => f.dataset.findFile);
    // Another search: the results before stay until the next ones come.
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
});
