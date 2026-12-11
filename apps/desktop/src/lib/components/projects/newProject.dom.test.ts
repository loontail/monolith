// The ways to add a project beside the folder picker, over the dev mocks: New folder… and Clone a
// repository… make a folder beside the project they were opened from and add it, and every new
// project gets its card, where it is named and given its look; nothing of them trusts its folder.
// Clone lists what the Git profile's integrations reach, says what stands where it goes before it is
// pressed, offers a free name, and takes an empty folder.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { gitOps } from '$lib/git';
import { gitProfiles } from '$lib/git-profiles';
import { gitApi, gitBindings, useGitApi, type GitApi, type OpResult } from '$lib/git/api';
import { inFolder, parentFolder } from '$lib/projects/name';
import { app, projectMeta, projects } from '$lib/stores';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import NewProjectDialogs from './NewProjectDialogs.svelte';

const until = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i++) await settle();
};
async function type(selector: string, text: string) {
  const field = $(selector) as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}
const submit = async (dialog: string) => {
  ($(`${dialog} form`) as HTMLFormElement).requestSubmit();
  await settle();
};
const primary = (dialog: string) =>
  $(`[role="dialog"]:has(${dialog}) button[type="submit"], ${dialog} button[type="submit"]`);
/** A clone that went through; what the dialog reads of it is its kind. */
const done = (): OpResult =>
  ({ kind: 'done', detail: null, refsMoved: false, note: null }) as unknown as OpResult;

beforeAll(async () => {
  await installDevMocks('ref');
  await app.load();
  await gitProfiles.ensure();
}, 60_000);

/** Clone a repository…, opened beside `near`, on the tab asked for. */
async function openClone(near: string, tab: 'list' | 'address') {
  show(NewProjectDialogs, {});
  projects.making = { kind: 'clone', near };
  await until(() => all('[data-clone-tabs]').length > 0);
  if (tab === 'address') {
    await click(
      all('[data-clone-tabs] button').find((b) => b.textContent?.trim() === 'Address') as HTMLElement,
    );
    await until(() => all('input[data-git-address]').length > 0);
  } else await until(() => all('[data-remote-repo]').length > 0);
}
const into = () => $('[data-clone-into]').textContent?.trim() ?? '';

afterEach(async () => {
  vi.restoreAllMocks();
  projects.making = null;
  projects.added = null;
  projectMeta.editing = null;
  await cleanup();
});

describe('New folder', () => {
  it('starts beside the project it was opened from, makes the folder, shows it and its card', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    show(NewProjectDialogs, {});
    projects.making = { kind: 'folder', near: near.id };
    await until(() => all('[data-new-folder-name]').length > 0);
    expect($('[data-new-folder-place] [data-folder-path]').textContent?.trim()).toBe(parentFolder(near.path));
    // Nothing is made without a name: Create says so in its tooltip, the foot says nothing.
    expect(primary('[data-new-folder-name]').getAttribute('aria-disabled')).toBe('true');
    expect(primary('[data-new-folder-name]').getAttribute('data-tip')).toBe('Type a name');
    expect(all('[data-dialog-why]')).toEqual([]);
    await type('[data-new-folder-name]', ' beacon ');
    expect($('[data-new-folder-place] [data-folder-hint]').textContent).toContain(
      inFolder(parentFolder(near.path), 'beacon'),
    );
    await submit('[data-new-folder]');
    await until(() => projects.added !== null);
    const made = app.projects.find((p) => p.name === 'beacon');
    expect(made?.path).toBe(inFolder(parentFolder(near.path), 'beacon'));
    expect([projects.making, projects.added]).toEqual([null, made?.id]);
    await until(() => all('[data-added-name]').length > 0);
    expect(($('[data-added-name]') as HTMLInputElement).value).toBe('beacon');
  });

  it('says a name the place has under the name, and one no folder can have before asking', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    const create = vi.spyOn(projects, 'create');
    show(NewProjectDialogs, {});
    projects.making = { kind: 'folder', near: near.id };
    await until(() => all('[data-new-folder-name]').length > 0);
    await type('[data-new-folder-name]', 'a/b');
    expect(document.body.textContent).toContain('A folder name cannot hold');
    expect((primary('[data-new-folder-name]') as HTMLButtonElement).disabled).toBe(true);
    // The project's own folder name is taken in its place.
    await type('[data-new-folder-name]', near.path.split('\\').at(-1) ?? '');
    await submit('[data-new-folder]');
    await until(() => create.mock.calls.length > 0);
    await settle();
    expect(document.body.textContent).toContain('Not created: there is already something named');
    // What it would make is not said beside why it was not made.
    expect(document.body.textContent).not.toContain('Makes ');
    expect([projects.making?.kind, projects.added]).toEqual(['folder', null]);
  });
});

describe('the card of a new project', () => {
  it('renames on Done, opens the icon editor at its square, and leaves trust to the first chat', async () => {
    const project = app.projects[1];
    if (!project) throw new Error('no project');
    const rename = vi.spyOn(projects, 'rename').mockResolvedValue(null);
    show(NewProjectDialogs, {});
    projects.added = project.id;
    await until(() => all('[data-added-name]').length > 0);
    expect(($('[data-added-name]') as HTMLInputElement).value).toBe(project.name);
    expect($('[data-added-trust]').textContent).toContain('does not trust the folder for you');
    // No control of the card trusts the folder.
    expect(all('[data-added-project] button').some((b) => /trust/iu.test(b.textContent ?? ''))).toBe(false);
    // The pencil on its square opens the icon editor over the card; Cancel leaves the look.
    await click('[data-added-icon] [data-mark-pen]');
    expect(all('[data-icon-editor="project"]')).toHaveLength(1);
    await click('[data-icon-editor] [data-safe]');
    expect(all('[data-icon-editor]')).toHaveLength(0);
    expect(projectMeta.of(project.id).look).toBeNull();
    await type('[data-added-name]', 'Beacon 2');
    await submit('[data-added-project]');
    expect(rename).toHaveBeenCalledWith(project.id, 'Beacon 2', true);
    expect(projects.added).toBeNull();
  });

  it('keeps the folder’s name on Later', async () => {
    const project = app.projects[1];
    if (!project) throw new Error('no project');
    const rename = vi.spyOn(projects, 'rename').mockResolvedValue(null);
    show(NewProjectDialogs, {});
    projects.added = project.id;
    await until(() => all('[data-added-name]').length > 0);
    await type('[data-added-name]', 'Something else');
    await click(all('button').find((b) => b.textContent?.trim() === 'Later') as HTMLElement);
    expect(rename).not.toHaveBeenCalled();
    expect(projects.added).toBeNull();
  });
});

describe('Clone a repository', () => {
  it('starts the keys where it is typed in: the list’s search, not its tabs', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    await openClone(near.id, 'list');
    const inSearch = () => document.activeElement?.matches('input[data-remote-search]') ?? false;
    await until(inSearch);
    expect(inSearch()).toBe(true);
  });

  it('makes the folder named as the repository, clones into it, then shows its card', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    const clone = vi.spyOn(gitOps, 'clone').mockResolvedValue(done());
    await openClone(near.id, 'address');
    await type('input[data-git-address]', 'https://github.com/team/lighthouse.git');
    expect(($('[data-clone-name]') as HTMLInputElement).value).toBe('lighthouse');
    await until(() => all('[data-clone-into]').length > 0);
    expect(into()).toBe(`Makes ${inFolder(parentFolder(near.path), 'lighthouse')}`);
    await submit('[data-clone-project]');
    await until(() => projects.added !== null);
    const made = app.projects.find((p) => p.name === 'lighthouse');
    expect(clone.mock.calls[0]?.slice(0, 2)).toEqual([made?.id, 'https://github.com/team/lighthouse.git']);
    expect([projects.making, projects.added]).toEqual([null, made?.id]);
  });

  it('tries a failed clone again into the same folder, and discards the project on Cancel', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    const failed: OpResult = {
      kind: 'failed',
      failure: { code: 'network', subject: null, files: [], line: 'no route', output: false, op: 1 },
      detail: null,
    } as OpResult;
    const clone = vi.spyOn(gitOps, 'clone').mockResolvedValue(failed);
    const create = vi.spyOn(projects, 'create');
    const discard = vi.spyOn(projects, 'discard').mockResolvedValue(null);
    await openClone(near.id, 'address');
    await type('input[data-git-address]', 'https://github.com/team/quay.git');
    await until(() => all('[data-clone-into]').length > 0);
    await submit('[data-clone-project]');
    await until(() => clone.mock.calls.length === 1);
    await settle();
    await submit('[data-clone-project]');
    await until(() => clone.mock.calls.length === 2);
    expect(create).toHaveBeenCalledOnce();
    const made = app.projects.find((p) => p.name === 'quay');
    expect(clone.mock.calls.map((c) => c[0])).toEqual([made?.id, made?.id]);
    await settle();
    await click(all('button').find((b) => b.textContent?.trim() === 'Cancel') as HTMLElement);
    await until(() => discard.mock.calls.length > 0);
    expect(discard).toHaveBeenCalledWith(made?.id);
    expect([projects.making, projects.added]).toEqual([null, null]);
  });

  it('lists the profile’s repositories and clones the one picked into a folder of its name', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    const clone = vi.spyOn(gitOps, 'clone').mockResolvedValue(done());
    await openClone(near.id, 'list');
    // Nothing to clone yet: Clone says what it waits for in its tooltip.
    expect(primary('[data-clone-project]').getAttribute('data-tip')).toBe('Pick a repository');
    expect(all('[data-dialog-why]')).toEqual([]);
    await click('[data-remote-repo="h-personal-github:atlas-dev/atlas-docs"]');
    expect(($('[data-clone-name]') as HTMLInputElement).value).toBe('atlas-docs');
    await until(() => all('[data-clone-into]').length > 0);
    expect(into()).toBe(`Makes ${inFolder(parentFolder(near.path), 'atlas-docs')}`);
    // A name of the user's own stays for that repository.
    await type('[data-clone-name]', 'docs');
    await until(() => into() === `Makes ${inFolder(parentFolder(near.path), 'docs')}`);
    await submit('[data-clone-project]');
    await until(() => projects.added !== null);
    const made = app.projects.find((p) => p.name === 'docs');
    expect(clone.mock.calls[0]?.slice(0, 2)).toEqual([
      made?.id,
      'https://github.com/atlas-dev/atlas-docs.git',
    ]);
    // As the profile the list is of.
    expect(clone.mock.calls[0]?.[3]).toBe('personal');
  });

  it('keeps the list that shows, out of reach, while another profile’s lists are read', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    await openClone(near.id, 'list');
    await until(() => $('[data-clone-repos]').dataset.steady === 'ready');
    const repos = () => all('[data-remote-repo]').map((row) => row.dataset.remoteRepo);
    const before = repos();
    // The other profile's hosts and lists wait until they are let through.
    // What answers now, not the switch `gitApi` is.
    const keys = Object.keys(gitBindings) as (keyof GitApi)[];
    const now = Object.fromEntries(keys.map((k) => [k, gitApi[k]])) as unknown as GitApi;
    const waiting: (() => void)[] = [];
    let shut = true;
    const held = (name: 'gitProfileHosts' | 'gitProfileRepos') => {
      const call = now[name] as unknown as (...args: never[]) => Promise<unknown>;
      return (async (...args: never[]) => {
        const answer = await call(...args);
        if (shut) await new Promise<void>((done) => waiting.push(done));
        return answer;
      }) as never;
    };
    useGitApi({ ...now, gitProfileHosts: held('gitProfileHosts'), gitProfileRepos: held('gitProfileRepos') });
    try {
      await click('[data-clone-profile] [data-identity-picker]');
      const oss = all('[data-overlay="menu"] [role="menuitemradio"]').find((el) =>
        el.textContent?.includes('Open source'),
      );
      await click(oss as HTMLElement);
      await until(() => waiting.length > 0);
      const list = $('[data-clone-repos]');
      expect([list.dataset.steady, list.hasAttribute('inert'), before.length > 0]).toEqual([
        'pending',
        true,
        true,
      ]);
      // Past the moment a line of spinner stands in its place.
      await until(() => all('[data-clone-repos] > [data-steady-late]').length === 1);
      expect(repos()).toEqual([]);
      shut = false;
      for (const done of waiting.splice(0)) done();
      await until(() => $('[data-clone-repos]').dataset.steady === 'ready');
      expect(repos()).not.toEqual(before);
      expect(repos().length).toBeGreaterThan(0);
      expect($('[data-clone-repos]').hasAttribute('inert')).toBe(false);
    } finally {
      useGitApi(now);
    }
  });

  it('says a folder with files in it before Clone, and takes the free name in one click', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    const create = vi.spyOn(projects, 'create');
    await openClone(near.id, 'list');
    await click('[data-remote-repo="h-personal-github:loontail-labs/launcher"]');
    await until(() => all('[data-clone-taken]').length > 0);
    expect($('[data-clone-taken]').textContent).toContain(
      `${inFolder(parentFolder(near.path), 'launcher')} already has files in it.`,
    );
    expect($('[data-clone-name]').getAttribute('aria-invalid')).toBe('true');
    expect((primary('[data-clone-place]') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    expect(primary('[data-clone-place]').getAttribute('data-tip')).toBe('Pick another name');
    expect(all('[data-dialog-why]')).toEqual([]);
    await submit('[data-clone-project]');
    expect(create).not.toHaveBeenCalled();
    await click('[data-clone-free]');
    expect(($('[data-clone-name]') as HTMLInputElement).value).toBe('launcher-2');
    await until(() => all('[data-clone-into]').length > 0);
    expect(into()).toBe(`Makes ${inFolder(parentFolder(near.path), 'launcher-2')}`);
  });

  it('takes an empty folder of that name, and leaves a project that was there on Cancel', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    const failed = {
      kind: 'failed',
      failure: { code: 'network', subject: null, files: [], line: 'no route', output: false, op: 1 },
      detail: null,
    } as unknown as OpResult;
    vi.spyOn(gitOps, 'clone').mockResolvedValue(failed);
    const discard = vi.spyOn(projects, 'discard').mockResolvedValue(null);
    const create = vi.spyOn(projects, 'create').mockResolvedValue({ project: near, known: true });
    await openClone(near.id, 'address');
    await type('input[data-git-address]', 'https://github.com/team/harbor.git');
    await until(() => all('[data-clone-into]').length > 0 && into().includes('empty'));
    expect(into()).toBe(
      `${inFolder(parentFolder(near.path), 'harbor')}, an empty folder: the clone goes into it`,
    );
    await submit('[data-clone-project]');
    await until(() => create.mock.calls.length > 0);
    expect(create).toHaveBeenCalledWith(parentFolder(near.path), 'harbor', true);
    await settle();
    await click(all('button').find((b) => b.textContent?.trim() === 'Cancel') as HTMLElement);
    await settle();
    expect(discard).not.toHaveBeenCalled();
    expect(projects.making).toBeNull();
  });
});
