// The ways to add a project beside the folder picker, over the dev mocks: New folder… and Clone a
// repository… make a folder beside the project they were opened from and add it, and every new
// project gets its card, where it is named and given its look; nothing of them trusts its folder.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { gitOps } from '$lib/git';
import type { OpResult } from '$lib/git/api';
import { inFolder, parentFolder } from '$lib/projects/name';
import { app, projectMeta, projects } from '$lib/stores';
import { $, all, cleanup, click, settle, show } from '../ui/dom';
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
}, 60_000);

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
    // Nothing is made without a name: Create says so.
    expect(primary('[data-new-folder-name]').getAttribute('aria-disabled')).toBe('true');
    expect($('[data-dialog-why]').textContent?.trim()).toBe('Type a name');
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
    expect(document.body.textContent).toContain('there is already something named');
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
  it('makes the folder named as the repository, clones into it, then shows its card', async () => {
    const near = app.projects[0];
    if (!near) throw new Error('no project');
    const clone = vi.spyOn(gitOps, 'clone').mockResolvedValue(done());
    show(NewProjectDialogs, {});
    projects.making = { kind: 'clone', near: near.id };
    await until(() => all('input[data-git-address]').length > 0);
    await type('input[data-git-address]', 'https://github.com/team/lighthouse.git');
    expect($('[data-clone-into]').textContent).toContain(inFolder(parentFolder(near.path), 'lighthouse'));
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
    show(NewProjectDialogs, {});
    projects.making = { kind: 'clone', near: near.id };
    await until(() => all('input[data-git-address]').length > 0);
    await type('input[data-git-address]', 'https://github.com/team/harbor.git');
    await submit('[data-clone-project]');
    await until(() => clone.mock.calls.length === 1);
    await settle();
    await submit('[data-clone-project]');
    await until(() => clone.mock.calls.length === 2);
    expect(create).toHaveBeenCalledOnce();
    const made = app.projects.find((p) => p.name === 'harbor');
    expect(clone.mock.calls.map((c) => c[0])).toEqual([made?.id, made?.id]);
    await settle();
    await click(all('button').find((b) => b.textContent?.trim() === 'Cancel') as HTMLElement);
    await until(() => discard.mock.calls.length > 0);
    expect(discard).toHaveBeenCalledWith(made?.id);
    expect([projects.making, projects.added]).toEqual([null, null]);
  });
});
