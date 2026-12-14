// The widths a table's head was dragged to come back at the next start: the graph and a file's
// history read them from the webview's storage as they are first drawn, from inside the values
// derived of them. The graph's table is `git.table`: what was dragged of its columns before it had
// a head row (`git.graph`) is forgotten.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// As the app finds the storage at its start: before anything reads it.
vi.hoisted(() => {
  const tables = {
    'git.graph': { refs: 200, graph: 400 },
    'git.table': { refs: 100, graph: 90 },
    'git.history': { refs: 110, graph: 70 },
  };
  localStorage.setItem('monolith.columns', JSON.stringify({ v: 1, tables }));
});

import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, settle, show } from '@monolith/design-system/dom';
import HistoryOf from './FileHistory.svelte';
import GraphOf from './GraphView.svelte';

type View = Component<Record<string, unknown>>;
const GraphView = GraphOf as unknown as View;
const FileHistory = HistoryOf as unknown as View;

let repo: RepoState;

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.refresh();
});
afterEach(cleanup);

/** The widths a table's root gives its rows. */
const widths = (root: HTMLElement) =>
  Object.fromEntries(
    [...root.style.cssText.matchAll(/--col-(\w+):\s*(\d+)px/gu)].map((m) => [m[1], Number(m[2])]),
  );

describe('the widths that were dragged', () => {
  it('are the graph’s columns’ at the start, of its table, not of the one before its head row', async () => {
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    expect(widths($('[data-git-graph]'))).toMatchObject({ refs: 100, graph: 90 });
    expect(all('[data-git-graph-head] [data-column="refs"]')[0]?.style.width).toBe('100px');
    expect(all('[data-column-edges] [data-column="refs"]')[0]?.style.width).toBe('100px');
  });

  it('are a file history’s columns’ at the start (one it does not have any more is passed over)', async () => {
    show(FileHistory, { repoId: repo.id, path: 'src/session.rs', onpick: () => {} });
    await settle();
    expect(all('[data-git-history-row]').length).toBeGreaterThan(0);
    // Pressed as every row of a list is.
    expect(all('[data-git-history-row]').every((row) => row.classList.contains('row-press'))).toBe(true);
    expect(widths($('[data-git-history]'))).toMatchObject({ graph: 70 });
    // Its columns are the lanes, the message and when: not the names or who.
    expect(Object.keys(widths($('[data-git-history]'))).sort()).toEqual(['graph', 'message', 'when']);
    expect(all('[data-git-history-head] [data-column]').map((c) => c.dataset.column)).toEqual([
      'graph',
      'message',
      'when',
    ]);
  });
});
