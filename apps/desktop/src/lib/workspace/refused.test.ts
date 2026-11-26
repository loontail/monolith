import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GitTab from '$lib/components/git/GitTab.svelte';
import ChangesPanel from '$lib/components/git/panel/ChangesPanel.svelte';
import FileTree from '$lib/components/workspace/FileTree.svelte';
import SearchPanel from '$lib/components/workspace/SearchPanel.svelte';
import type { ProjectViewProps } from '$lib/components/shell/panels/state.svelte';
import { git } from '$lib/git';
import { gitBindings, useGitApi, type GitApi, type RepoList } from '$lib/git/api';
import { fakeGitApi, ok, refused, repoList, repoView } from '$lib/git/fake';
import { GitOps } from '$lib/git/ops.svelte';
import { GitProjects } from '$lib/git/projects.svelte';
import { GitStorage } from '$lib/git/storage';
import { refusedText } from '$lib/git/words';
import { i18n } from '$lib/i18n/index.svelte';
import type { RefusedRoot, RootRefusal } from '$lib/ipc/bindings';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { gitId, type TabRef } from '$lib/layout/strip';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from './index';
import { refusals } from './refused.svelte';

const P = 'p-refused';
const PANELS: Record<string, Component<ProjectViewProps>> = { files: FileTree, search: SearchPanel };
const TEXT: Record<RootRefusal, string> = {
  dataRoot: "This folder is inside Monolith's data folder, so Monolith shows no files there.",
  denied:
    'Monolith does not open this folder, so it shows no files there. The folder is protected, or it links to a place Monolith does not read.',
  unavailable: 'This folder is gone or could not be read, so Monolith shows no files there.',
};
const REASONS = Object.keys(TEXT) as RootRefusal[];

let answer: RefusedRoot[] = [];
// Each case its own project: the app's Git state is one for all of them.
let project = 0;
let id = P;

const textOf = (html: string) =>
  html
    .replace(/<!--.*?-->/gs, '')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .replace(/\s+/g, ' ');
const show = (panel: Component<ProjectViewProps>) =>
  textOf(
    render(SlotHarness, { props: { component: panel, props: { projectId: id, chat: undefined } } }).body,
  );
const panelText = () =>
  textOf(
    render(SlotHarness, {
      props: { component: ChangesPanel, props: { context: { projectId: id, chat: null, session: null } } },
    }).body,
  );
const tabText = () => {
  const tab: TabRef = { id: gitId(id), kind: 'git', title: '', projectId: id };
  return textOf(render(SlotHarness, { props: { component: GitTab, props: { tab, visible: false } } }).body);
};
/** What the core answers for the folder, read as a view would. */
async function listed(list: RepoList | (() => ReturnType<GitApi['gitRepos']>)): Promise<void> {
  useGitApi(fakeGitApi({ gitRepos: typeof list === 'function' ? list : () => ok(list) }));
  await git.rescan(id);
}
const refusedFolder = (reason: RootRefusal) => repoList({ folder: { state: 'refused', reason }, repos: [] });
const both = () => `${panelText()} | ${tabText()}`;

beforeEach(() => {
  answer = [];
  id = `${P}-${++project}`;
  useWorkspace({
    wsRefusedRoots: async () => ({ status: 'ok', data: answer }),
  } as Partial<WorkspaceApi> as WorkspaceApi);
});
afterEach(async () => {
  answer = [];
  await refusals.check(id);
  useWorkspace(workspaceBindings);
  useGitApi(gitBindings);
});

describe('a project folder that is not a workspace root (SEC-01)', () => {
  it.each(REASONS)('Files, Git and Search say why: %s', async (reason) => {
    answer = [{ kind: 'project', reason }];
    await refusals.check(id);
    for (const [name, panel] of Object.entries(PANELS)) expect(show(panel), name).toContain(TEXT[reason]);
    await listed(refusedFolder(reason));
    for (const text of [panelText(), tabText()]) {
      expect(text).toContain(i18n.t('git.state.refused'));
      expect(text).toContain(refusedText(reason));
      // Not beside a sentence that says something else, and nothing to commit with.
      expect(text).not.toContain(i18n.t('git.state.none'));
      expect(text).not.toContain(i18n.t('git.state.create'));
      expect(text).not.toContain(i18n.t('git.commit.label'));
    }
  });

  it('say nothing while the folder is a root, or only a worktree of it is not', async () => {
    for (answer of [[], [{ kind: 'worktree', reason: 'unavailable' }] as RefusedRoot[]]) {
      await refusals.check(id);
      expect(refusals.of(id)).toBeNull();
      for (const [name, panel] of Object.entries(PANELS))
        for (const text of Object.values(TEXT)) expect(show(panel), name).not.toContain(text);
    }
    await listed(repoList({ repos: [] }));
    expect(both()).not.toContain(i18n.t('git.state.refused'));
    expect(panelText()).toContain(i18n.t('git.state.none'));
  });

  it('Git names a refused repository and why, beside the ones it lists', async () => {
    const inside = repoView({
      id: 'r-in',
      key: 'c:\\p\\in\\.git',
      name: 'in',
      rel: 'in',
      path: 'C:\\p\\in',
      kind: 'nested',
      problem: { kind: 'refused', reason: 'denied' },
    });
    await listed(repoList({ repos: [repoView({ name: 'the-repo' }), inside] }));
    expect(git.repositories(id).map((r) => r.name)).toEqual(['the-repo', 'in']);
    // Picked, it says why and offers nothing to commit with.
    git.pick(id, 'r-in');
    for (const text of [panelText(), tabText()]) {
      expect(text).toContain(refusedText('denied'));
      expect(text).not.toContain(i18n.t('git.commit.label'));
    }
    // Nothing but a refused one: no "no repository here".
    await listed(repoList({ repos: [{ ...inside, rel: '' }] }));
    expect(both()).toContain(refusedText('denied'));
    expect(both()).not.toContain(i18n.t('git.state.none'));
  });

  it('the Git tab never hides: it says what there is, or why there is nothing', async () => {
    let resolve: (list: RepoList) => void = () => {};
    const waiting = listed(() => new Promise((r) => (resolve = (list) => r({ status: 'ok', data: list }))));
    expect(tabText()).toContain(i18n.t('git.state.lookingIn', { path: '' }).trim());
    resolve(repoList({ repos: [] }));
    await waiting;
    expect(tabText()).toContain(i18n.t('git.state.none'));
    expect(tabText()).toContain(i18n.t('git.state.create'));
    await listed(() => refused('platform', 'no such folder'));
    expect(tabText()).toContain(i18n.t('git.state.unreadable'));
    // What was said is the detail, folded away: no raw message in the sentence.
    expect(tabText()).not.toContain('no such folder');
    expect(tabText()).toContain(i18n.t('ui.details'));
    expect(tabText()).toContain(i18n.t('git.tryAgain'));
    await listed(refusedFolder('dataRoot'));
    expect(tabText()).toContain(refusedText('dataRoot'));
  });

  it('a refused or unknown repository reads the list again', async () => {
    for (const [code, again] of [
      ['repoRefused', 1],
      ['repoUnknown', 1],
      ['gitBusy', 0],
    ] as const) {
      let asked = 0;
      const projects = new GitProjects({
        ops: new GitOps(),
        storage: new GitStorage(),
        api: fakeGitApi({
          gitRepos: () => {
            asked++;
            return ok(repoList());
          },
          gitRepo: () => refused(code),
        }),
      });
      await projects.ensure(id);
      expect(asked, code).toBe(1);
      await projects.shown(id, 'tab')?.refresh();
      await vi.waitFor(() => expect(asked, code).toBe(1 + again));
    }
  });

  it('a later look clears it; a core that does not answer leaves it', async () => {
    answer = [{ kind: 'project', reason: 'denied' }];
    await refusals.check(id);
    useWorkspace({
      wsRefusedRoots: async () => {
        throw new Error('no core');
      },
    } as Partial<WorkspaceApi> as WorkspaceApi);
    await refusals.check(id);
    expect(refusals.of(id)).toBe('denied');
    useWorkspace({
      wsRefusedRoots: async () => ({ status: 'ok', data: [] }),
    } as Partial<WorkspaceApi> as WorkspaceApi);
    await refusals.check(id);
    expect(refusals.of(id)).toBeNull();
    expect(refusals.of('never-asked')).toBeNull();
    expect(refusals.of(null)).toBeNull();
  });
});
