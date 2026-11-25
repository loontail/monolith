import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RefusedFolder from '$lib/components/files/RefusedFolder.svelte';
import GitPanel from '$lib/components/git/GitPanel.svelte';
import RepoTab from '$lib/components/git/RepoTab.svelte';
import type { ProjectViewProps } from '$lib/components/shell/panels/state.svelte';
import GitTab from '$lib/components/shell/views/GitTab.svelte';
import { git } from '$lib/git';
import type { Repo, RepoList } from '$lib/git/compat';
import { fakeGitApi, refused } from '$lib/git/fake';
import { GitStore } from '$lib/git/store.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import type { RefusedRoot, RootRefusal } from '$lib/ipc/bindings';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { gitId, type TabRef } from '$lib/layout/strip';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from './index';
import { refusals } from './refused.svelte';

const P = 'p-refused';
const PANELS: Record<string, Component<ProjectViewProps>> = {
  git: GitPanel,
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
const gitTab: TabRef = { id: gitId(P), kind: 'git', title: '', projectId: P };
const tabText = (base: string) => {
  const target = { scope: { kind: 'project' as const, id: P }, base, path: '' };
  const tab = { ...gitTab, target };
  return textOf(render(SlotHarness, { props: { component: RepoTab, props: { tab, visible: false } } }).body);
};
const gitText = () =>
  textOf(render(SlotHarness, { props: { component: GitTab, props: { tab: gitTab, visible: false } } }).body);

beforeEach(() => {
  answer = [];
  useWorkspace({
    wsRefusedRoots: async () => ({ status: 'ok', data: answer }),
  } as Partial<WorkspaceApi> as WorkspaceApi);
  repoList();
});
afterEach(async () => {
  answer = [];
  await refusals.check(P);
  useWorkspace(workspaceBindings);
});

describe('a project folder that is not a workspace root (SEC-01)', () => {
  it.each(Object.keys(TEXT) as RootRefusal[])('Files and Git say why: %s', async (reason) => {
    answer = [{ kind: 'project', reason }];
    await refusals.check(P);
    repoList({ refused: reason });
    for (const [name, panel] of Object.entries(PANELS)) expect(show(panel), name).toContain(TEXT[reason]);
    // The Files panel's words, with the one thing that helps.
    const files = textOf(
      render(RefusedFolder, { props: { reason, onreveal: () => {}, onretry: () => {} } }).body,
    );
    expect(files).toContain(TEXT[reason]);
    expect(files).toContain(reason === 'unavailable' ? i18n.t('ui.tryAgain') : i18n.t('files.reveal'));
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

  it('the Git tab never hides: it says what there is, or why there is nothing', () => {
    const again = i18n.t('shell.git.again');
    git.projects[P] = { list: null, loading: true, error: null, revision: 0 };
    expect(gitText()).toContain(i18n.t('shell.git.loading'));
    git.projects[P] = {
      list: null,
      loading: false,
      error: { kind: 'platform', code: null, message: 'no such folder' },
      revision: 0,
    };
    expect(gitText()).toContain(i18n.t('shell.git.failed', { reason: 'no such folder' }));
    expect(gitText()).toContain(again);
    repoList();
    expect(gitText()).toContain(i18n.t('shell.git.none'));
    expect(gitText()).toContain(again);
    repoList({ refused: 'dataRoot' });
    expect(gitText()).toContain(TEXT.dataRoot);
    repoList({ refusedRepos: [{ path: 'C:/p', rel: '', reason: 'denied' }] });
    expect(gitText()).toContain(i18n.t('git.refused.denied'));
  });

  it('a refused id reads the list again', async () => {
    let asked = 0;
    const store = new GitStore({
      api: fakeGitApi({
        gitRepos: () => {
          asked++;
          return refused('gitFailed');
        },
      }),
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
