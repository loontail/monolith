// The project switcher: what it says under the project's name (the branch of one repository, else
// where the folder stands).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { $, cleanup, settle, show } from '$lib/components/ui/dom';
import { git } from '$lib/git';
import { gitBindings, useGitApi } from '$lib/git/api';
import { fakeGitApi, ok, repoList, repoView } from '$lib/git/fake';
import type { RepoList } from '$lib/git/api';
import { app, layout } from '$lib/stores';
import { project } from '$lib/testing';
import SideBar from './SideBar.svelte';
import { side } from './sideState.svelte';

const HOME = 'C:\\Users\\<user>';
const FOLDER = `${HOME}\\src\\atlas`;
const ROOT = repoView({ key: `${FOLDER.toLowerCase()}\\.git`, path: FOLDER });
const WEB = repoView({
  id: 'web0123456789abc',
  key: `${FOLDER.toLowerCase()}\\web\\.git`,
  name: 'web',
  rel: 'web',
  path: `${FOLDER}\\web`,
  kind: 'nested',
});
let list: RepoList = repoList({ repos: [ROOT] });

const head = () => $('[data-side-bar] [data-side-row="project"]');
const line = () => {
  const el = head().querySelector('[data-project-branch], [data-project-folder]') as HTMLElement;
  return [el.hasAttribute('data-project-branch') ? 'branch' : 'folder', el.textContent?.trim()];
};

/** The folder is looked through again, with `repos` in it. */
async function holds(over: Partial<RepoList>): Promise<void> {
  list = repoList(over);
  await git.rescan('p1');
  await settle();
}

beforeEach(async () => {
  useGitApi(fakeGitApi({ gitRepos: () => ok(list) }));
  app.info = { home: HOME } as never;
  app.projects = [project('p1', 'atlas', { path: FOLDER })];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = true;
  side.picked = null;
});
afterEach(async () => {
  await cleanup();
  layout.forget();
  app.info = null;
  app.projects = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
  useGitApi(gitBindings);
});

describe('under the name', () => {
  it('is the branch of a folder that is one repository', async () => {
    show(SideBar, {});
    await holds({ repos: [ROOT, { ...WEB, kind: 'submodule' }] });
    expect(line()).toEqual(['branch', 'main']);
  });

  it('is where the folder stands, the home folder as ~, while it holds several or none at its root', async () => {
    show(SideBar, {});
    await holds({ repos: [ROOT, WEB] });
    expect(line()).toEqual(['folder', '~\\src']);
    await holds({ folder: { state: 'none' }, repos: [WEB] });
    expect(line()).toEqual(['folder', '~\\src']);
    // Its whole path is the tooltip's.
    expect(head().dataset.tip).toBe(FOLDER);
  });
});
