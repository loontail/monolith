// The widths a table's head was dragged to come back at the next start: the graph and a file's
// history read them from the webview's storage as they are first drawn, from inside the values
// derived of them.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// As the app finds the storage at its start: before anything reads it.
vi.hoisted(() => {
  const tables = { 'git.graph': { refs: 100, graph: 90 }, 'git.history': { refs: 110, graph: 70 } };
  localStorage.setItem('monolith.columns', JSON.stringify({ v: 1, tables }));
});

import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, settle, show } from '../ui/dom';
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
  it('are the graph’s columns’ at the start', async () => {
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    expect(widths($('[data-git-graph]'))).toMatchObject({ refs: 100, graph: 90 });
    expect(all('[data-column="refs"]')[0]?.style.width).toBe('100px');
  });

  it('are a file history’s columns’ at the start (one it does not have any more is passed over)', async () => {
    show(FileHistory, { repoId: repo.id, path: 'src/session.rs', onpick: () => {} });
    await settle();
    expect(all('[data-git-history-row]').length).toBeGreaterThan(0);
    expect(widths($('[data-git-history]'))).toMatchObject({ graph: 70 });
    expect(widths($('[data-git-history]'))).not.toHaveProperty('refs');
  });
});
