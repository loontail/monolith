import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileTree from '$lib/components/workspace/FileTree.svelte';
import GitPanel from '$lib/components/git/GitPanel.svelte';
import RepoTab from '$lib/components/git/RepoTab.svelte';
import SearchPanel from '$lib/components/workspace/SearchPanel.svelte';
import { shownProjectViews, type ProjectViewProps } from '$lib/components/layout/project-views';
import { git } from '$lib/git';
import type { GitApi } from '$lib/git/api';
import type { Repo, RepoList } from '$lib/git/compat';
import { GitStore } from '$lib/git/store.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import type { RefusedRoot, RootRefusal } from '$lib/ipc/bindings';
import { layout } from '$lib/stores';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { PROJECT_VIEWS } from '$lib/stores/ui.svelte';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from './index';
import { refusals } from './refused.svelte';

const P = 'p-refused';
const PANELS: Record<string, Component<ProjectViewProps>> = {
  files: FileTree,
  git: GitPanel,
  search: SearchPanel,
};
const TEXT: Record<RootRefusal, string> = {
  dataRoot: "This folder is inside Monolith's data folder, so Monolith shows no files there.",
  denied:
    'Monolith does not open this folder, so it shows no files there. The folder is protected, or it links to a place Monolith does not read.',
  unavailable: 'This folder is gone or could not be read, so Monolith shows no files there.',
};

let answer: RefusedRoot[] = [];
const textOf = (html: string) =>
  html
    .replace(/<!--.*?-->/gs, '')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&#39;', "'")
    .replace(/\s+/g, ' ');
const show = (panel: Component<ProjectViewProps>) =>
  textOf(render(SlotHarness, { props: { component: panel, props: { projectId: P, chat: undefined } } }).body);
const repoList = (over: Partial<RepoList> = {}) => {
  git.projects[P] = {
    list: {
      refused: null,
      refusedRepos: [],
      repos: [],
      partial: false,
      problem: null,
      ...over,
    },
    loading: false,
    error: null,
    revision: 0,
  };
};
const tabText = (base: string) => {
  const target = { scope: { kind: 'project' as const, id: P }, base, path: '' };
  const tab = { id: 't', kind: 'gitRepo' as const, title: 'Git', target };
  return textOf(render(SlotHarness, { props: { component: RepoTab, props: { tab, visible: false } } }).body);
};

beforeEach(() => {
  answer = [];
  useWorkspace({
    wsRefusedRoots: async () => ({ status: 'ok', data: answer }),
  } as Partial<WorkspaceApi> as WorkspaceApi);
  layout.use(P);
  repoList();
});
afterEach(async () => {
  answer = [];
  await refusals.check(P);
  useWorkspace(workspaceBindings);
  layout.use(null);
});

describe('a project folder that is not a workspace root (SEC-01)', () => {
  it.each(Object.keys(TEXT) as RootRefusal[])('Files, Git and Search say why: %s', async (reason) => {
    answer = [{ kind: 'project', reason }];
    await refusals.check(P);
    repoList({ refused: reason });
    for (const [name, panel] of Object.entries(PANELS)) expect(show(panel), name).toContain(TEXT[reason]);
    // Not beside a sentence that says something else, and nothing to commit with.
    expect(show(GitPanel)).not.toContain(i18n.t('git.panel.none'));
    expect(show(GitPanel)).not.toContain(i18n.t('git.commit.button'));
    // A repository's tab that was open says the same.
    expect(tabText('C:/p')).toContain(TEXT[reason]);
    expect(tabText('C:/p')).not.toContain(i18n.t('git.commit.button'));
  });

  it('say nothing while the folder is a root, or only a worktree of it is not', async () => {
    for (answer of [[], [{ kind: 'worktree', reason: 'unavailable' }] as RefusedRoot[]]) {
      await refusals.check(P);
      expect(refusals.of(P)).toBeNull();
      for (const [name, panel] of Object.entries(PANELS))
        for (const text of Object.values(TEXT)) expect(show(panel), name).not.toContain(text);
    }
    expect(show(GitPanel)).toContain(i18n.t('git.panel.none'));
  });

  it('Git names a refused repository and why, beside the ones it lists', () => {
    const listed = {
      id: 'r',
      path: 'C:/p',
      name: 'the-repo',
      rel: '',
      kind: 'root',
      status: null,
    } as unknown;
    repoList({
      repos: [listed as Repo],
      refusedRepos: [
        { path: 'D:/data/wt', rel: 'D:/data/wt', reason: 'dataRoot' },
        { path: 'C:/p/in', rel: 'in', reason: 'denied' },
      ],
    });
    const text = show(GitPanel);
    expect(text).toContain('the-repo');
    expect(text).toContain(`D:/data/wt ${i18n.t('git.refused.dataRoot')}`);
    expect(text).toContain(`in ${i18n.t('git.refused.denied')}`);
    expect(text).not.toContain(TEXT.dataRoot);
    expect(tabText('d:/DATA/wt')).toContain(i18n.t('git.refused.dataRoot'));
    expect(tabText('C:/elsewhere')).toContain(i18n.t('git.tab.gone', { path: 'C:/elsewhere' }));
    // Nothing but a refused one: no "no repository here".
    repoList({ refusedRepos: [{ path: 'C:/p', rel: '', reason: 'dataRoot' }] });
    expect(show(GitPanel)).toContain(`C:/p ${i18n.t('git.refused.dataRoot')}`);
    expect(show(GitPanel)).not.toContain(i18n.t('git.panel.none'));
  });

  it('Git is listed to show a repository or to say why not', () => {
    const ids = () => shownProjectViews(PROJECT_VIEWS).map((v) => v.id);
    expect(ids()).toEqual(['files', 'search']);
    for (const over of [
      { refused: 'dataRoot' as const },
      { refusedRepos: [{ path: 'C:/p', rel: '', reason: 'denied' as const }] },
    ]) {
      repoList(over);
      expect(ids()).toEqual(['files', 'git', 'search']);
    }
  });

  it('a refused id reads the list again', async () => {
    let asked = 0;
    const store = new GitStore({
      api: {
        gitWatch: async () => ({ status: 'ok', data: 1 }),
        gitUnwatch: async () => ({ status: 'ok', data: null }),
        gitRepos: async () => {
          asked++;
          return { status: 'error', error: { kind: 'platform', code: null, message: '' } };
        },
      } as unknown as GitApi,
    });
    for (const code of ['repoRefused', 'repoUnknown', 'gitBusy', null]) store.staleOn(`p-${code}`, code);
    await vi.waitFor(() => expect(asked).toBe(2));
  });

  it('a later look clears it; a core that does not answer leaves it', async () => {
    answer = [{ kind: 'project', reason: 'denied' }];
    await refusals.check(P);
    useWorkspace({
      wsRefusedRoots: async () => {
        throw new Error('no core');
      },
    } as Partial<WorkspaceApi> as WorkspaceApi);
    await refusals.check(P);
    expect(refusals.of(P)).toBe('denied');
    useWorkspace({
      wsRefusedRoots: async () => ({ status: 'ok', data: [] }),
    } as Partial<WorkspaceApi> as WorkspaceApi);
    await refusals.check(P);
    expect(refusals.of(P)).toBeNull();
    expect(refusals.of('never-asked')).toBeNull();
    expect(refusals.of(null)).toBeNull();
  });
});
