import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import FileTree from '$lib/components/workspace/FileTree.svelte';
import GitPanel from '$lib/components/git/GitPanel.svelte';
import SearchPanel from '$lib/components/workspace/SearchPanel.svelte';
import { shownProjectViews, type ProjectViewProps } from '$lib/components/layout/project-views';
import { git } from '$lib/git';
import type { Repo } from '$lib/git/api';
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
  dataRoot: "This folder is inside Dardanus's data folder, so Dardanus shows no files there.",
  denied:
    'Dardanus does not open this folder, so it shows no files there. The folder is protected, or it links to a place Dardanus does not read.',
  unavailable: 'This folder is gone or could not be read, so Dardanus shows no files there.',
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
const repos = (list: Repo[]) => {
  git.projects[P] = {
    list: { folder: 'C:/p', repos: list, more: 0, partial: false, problem: null, problemDetail: null },
    loading: false,
    error: null,
    revision: 0,
  };
};

beforeEach(() => {
  answer = [];
  useWorkspace({
    wsRefusedRoots: async () => ({ status: 'ok', data: answer }),
  } as Partial<WorkspaceApi> as WorkspaceApi);
  layout.use(P);
  repos([]);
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
    for (const [name, panel] of Object.entries(PANELS)) expect(show(panel), name).toContain(TEXT[reason]);
    // Not beside a sentence that says something else.
    expect(show(GitPanel)).not.toContain(i18n.t('git.panel.none'));
  });

  it('say nothing while the folder is a root, or only a worktree of it is not', async () => {
    for (answer of [[], [{ kind: 'worktree', reason: 'unavailable' }] as RefusedRoot[]]) {
      await refusals.check(P);
      expect(refusals.of(P)).toBeNull();
      for (const [name, panel] of Object.entries(PANELS))
        for (const text of Object.values(TEXT)) expect(show(panel), name).not.toContain(text);
    }
  });

  it('Git is listed to say it, and lists a repository there as before', async () => {
    const ids = () => shownProjectViews(PROJECT_VIEWS).map((v) => v.id);
    expect(ids()).toEqual(['files', 'search']);
    answer = [{ kind: 'project', reason: 'dataRoot' }];
    await refusals.check(P);
    expect(ids()).toEqual(['files', 'git', 'search']);
    repos([
      { id: 'r', path: 'C:/p', name: 'the-repo', rel: '', kind: 'root', status: null } as unknown as Repo,
    ]);
    expect(show(GitPanel)).toContain('the-repo');
    expect(show(GitPanel)).not.toContain(TEXT.dataRoot);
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
