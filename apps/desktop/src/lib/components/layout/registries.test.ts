import { describe, expect, it } from 'vitest';
import { git } from '$lib/git';
import type { Repo } from '$lib/git/api';
import { closable, CHAT_TAB, emptySet } from '$lib/layout/tabs';
import { layout } from '$lib/stores';
import { CENTER_TAB_KINDS, PANEL_TABS, PROJECT_VIEWS } from '$lib/stores/ui.svelte';
import { PANEL_TAB_VIEWS } from '../chat/panel/tabs';
import { PROJECT_VIEW_COUNTS, PROJECT_VIEW_VIEWS, shownProjectViews } from './project-views';
import { CENTER_TAB_VIEWS } from './tab-kinds';

const unique = (ids: readonly string[]) => new Set(ids).size === ids.length;

describe('the layout registries (W3-13 phase B)', () => {
  it('tab kinds: unique, each with a view, the chat kind pinned', () => {
    const ids = CENTER_TAB_KINDS.map((k) => k.id);
    expect(unique(ids)).toBe(true);
    expect(ids).toEqual(['chat', 'file', 'preview', 'diff', 'review', 'gitRepo', 'browser']);
    for (const id of ids) expect(CENTER_TAB_VIEWS[id], id).toBeTruthy();
    expect(Object.keys(CENTER_TAB_VIEWS).sort()).toEqual([...ids].sort());
    // The pinned chat tab is in every set and never closes.
    expect(emptySet().tabs[0]).toMatchObject({ id: CHAT_TAB, kind: 'chat' });
    expect(closable(CHAT_TAB)).toBe(false);
  });

  it('the context panel: the chat section keeps PANEL_TABS, the project section has its own', () => {
    expect(unique(PANEL_TABS.map((t) => t.id))).toBe(true);
    for (const tab of PANEL_TABS) expect(PANEL_TAB_VIEWS[tab.id], tab.id).toBeTruthy();
    const ids = PROJECT_VIEWS.map((v) => v.id);
    expect(unique(ids)).toBe(true);
    expect(ids).toEqual(['files', 'git', 'search']);
    for (const id of ids) expect(PROJECT_VIEW_VIEWS[id], id).toBeTruthy();
  });

  it('lists only the project views that work (ui-v2 R1): Files and Search now, Git with W4-04', () => {
    expect(shownProjectViews(PROJECT_VIEWS).map((v) => v.id)).toEqual(['files', 'search']);
  });

  it('lists Git while the project folder holds a repository, with its changed files (W4-04)', () => {
    const repo = (id: string, total: number) =>
      ({ id, path: `C:/p/${id}`, status: { total } }) as unknown as Repo;
    layout.use('p-registry-git');
    git.projects['p-registry-git'] = {
      list: {
        folder: 'C:/p',
        repos: [repo('a', 2), repo('b', 1)],
        refused: null,
        refusedRepos: [],
        more: 0,
        partial: false,
        problem: null,
        problemDetail: null,
      },
      loading: false,
      error: null,
      revision: 0,
    };
    expect(shownProjectViews(PROJECT_VIEWS).map((v) => v.id)).toEqual(['files', 'git', 'search']);
    expect(PROJECT_VIEW_COUNTS.git?.('p-registry-git')).toBe(3);
    git.projects['p-registry-git'] = { list: null, loading: false, error: null, revision: 0 };
    expect(shownProjectViews(PROJECT_VIEWS).map((v) => v.id)).toEqual(['files', 'search']);
    layout.use(null);
  });
});
