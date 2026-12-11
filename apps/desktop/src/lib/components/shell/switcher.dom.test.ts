// The project switcher: what it says under the project's name (the branch of one repository, else
// where the folder stands), and the marks of its list's rows.

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import { git } from '$lib/git';
import { gitBindings, useGitApi } from '$lib/git/api';
import { fakeGitApi, ok, repoList, repoView } from '$lib/git/fake';
import type { RepoList } from '$lib/git/api';
import { app, layout } from '$lib/stores';
import { chat, project } from '$lib/testing';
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

  it('stays blank until the repositories are read, then is the branch the list names', async () => {
    // A project of its own: the store keeps what it read of the others.
    const path = `${HOME}\\src\\beacon`;
    let answer: (list: RepoList) => void = () => undefined;
    const held = new Promise<RepoList>((resolve) => (answer = resolve));
    useGitApi(
      fakeGitApi({
        gitRepos: () => held.then(ok),
        // The repository's own read never comes: the list's HEAD is enough.
        gitRepo: () => new Promise(() => undefined),
      }),
    );
    app.projects = [project('p9', 'beacon', { path })];
    show(SideBar, {});
    await settle();
    expect(head().querySelector('[data-project-branch], [data-project-folder]')).toBeNull();
    expect(head().querySelector('[data-project-unread]')).not.toBeNull();
    answer(
      repoList({
        repos: [
          repoView({
            id: 'beacon0123456789',
            key: `${path.toLowerCase()}\\.git`,
            path,
            head: 'fix/rounding',
          }),
        ],
      }),
    );
    await settle();
    expect(line()).toEqual(['branch', 'fix/rounding']);
    expect(head().querySelector('[data-project-unread]')).toBeNull();
  });

  it('is the folder at once where the folder is gone', async () => {
    useGitApi(fakeGitApi({ gitRepos: () => new Promise(() => undefined) }));
    app.projects = [project('p8', 'gone', { path: `${HOME}\\old\\gone`, missing: true })];
    show(SideBar, {});
    await settle();
    expect(line()).toEqual(['folder', '~\\old']);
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

describe('its list', () => {
  /** What stands at a row's end, after its name: words, the one place of its mark, its digit. */
  const end = (id: string) => {
    const row = $(`[data-project-switch] [data-value="${id}"]`);
    const place = row.querySelector('[data-switch-mark]') as HTMLElement;
    const mark = place.firstElementChild as HTMLElement | null;
    return {
      mark: mark === null ? null : mark.hasAttribute('data-switch-current') ? 'check' : mark.dataset.mark,
      next: place.nextElementSibling?.hasAttribute('data-switch-key') ?? false,
    };
  };

  it('has one place for a row’s mark, right before its digit: the check, else its chats’ mark', async () => {
    app.projects = [project('p1', 'atlas', { path: FOLDER }), project('p2', 'billing'), project('p3', 'web')];
    app.sessions = [chat('w', 'p2', { status: { state: 'working' } }, 1), chat('a', 'p1', {}, 2)];
    show(SideBar, {});
    await settle();
    await click(head());
    expect([end('p1'), end('p2'), end('p3')]).toEqual([
      { mark: 'check', next: true },
      { mark: 'working', next: true },
      { mark: null, next: true },
    ]);
    // One check, never one hidden in every other row.
    expect(all('[data-project-switch] svg.lucide-check')).toHaveLength(1);
  });

  it('moves the check to the project picked at once, and the side bar shows it', async () => {
    app.projects = [project('p1', 'atlas', { path: FOLDER }), project('p2', 'billing')];
    show(SideBar, {});
    await settle();
    await click(head());
    $('[data-project-switch] [data-value="p2"]').click();
    flushSync();
    // While the list goes: one check, on the project picked.
    const checks = all('[data-project-switch] [data-switch-current]');
    expect(checks.map((el) => el.closest<HTMLElement>('[data-pick-row]')?.dataset.value)).toEqual(['p2']);
    await settle();
    expect(head().dataset.projectHead).toBe('p2');
  });
});
