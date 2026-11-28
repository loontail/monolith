// The Git views' parts in a DOM: the Changes panel opens the Git tab of what it shows; the tiles of
// the refs draw their rows as they are needed; a long card of files with something under it scrolls
// on its own.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import { change } from '$lib/git/fake';
import type { RepoState } from '$lib/git/repo.svelte';
import { layout } from '$lib/stores';
import { $, all, cleanup, click, press, settle, show } from '../ui/dom';
import FilesOf from './FileList.svelte';
import ActionsOf from './panel/ChangesActions.svelte';
import RefsOf from './RefsColumn.svelte';
import PaneOf from './WorkingPane.svelte';

type View = Component<Record<string, unknown>>;
const ChangesActions = ActionsOf as unknown as View;
const FileList = FilesOf as unknown as View;
const RefsColumn = RefsOf as unknown as View;
const WorkingPane = PaneOf as unknown as View;

/** The reference's atlas, under the mocks' `flags`. */
async function atlas(flags = 'ref'): Promise<RepoState> {
  await installDevMocks(flags);
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const repo = view ? git.repo(view.id) : undefined;
  if (!repo) throw new Error('no atlas');
  await repo.refresh();
  return repo;
}

afterEach(cleanup);

describe('the Changes panel’s header', () => {
  it('opens the Git tab of the project, at the checkout the panel shows', async () => {
    const repo = await atlas();
    show(ChangesActions, { context: { projectId: ATLAS, chat: null, session: null } });
    await settle();
    const button = $('[data-git-panel-open]');
    expect(button.getAttribute('aria-label')).toBe('Open in the Git tab');
    await click(button);
    await settle();
    expect([layout.active.kind, layout.active.projectId]).toEqual(['git', ATLAS]);
    expect(git.view(ATLAS, 'tab')?.id).toBe(repo.id);
  });

  it('is not there without a project', async () => {
    await atlas();
    show(ChangesActions, { context: { projectId: null, chat: null, session: null } });
    await settle();
    expect(document.querySelector('[data-git-panel-open]')).toBeNull();
  });
});

describe('the tiles of the refs', () => {
  const drawn = (tile: string) => all(`[data-ref-tile="${tile}"] [data-ref-row]`).length;

  async function many(): Promise<RepoState> {
    const repo = await atlas('ref,git-refs-many');
    await repo.needRefs();
    show(RefsColumn, { projectId: ATLAS, repo });
    await settle();
    return repo;
  }

  it('draw their first rows, and no row asks to show all', async () => {
    await many();
    expect([drawn('local'), drawn('remote'), drawn('tags')]).toEqual([40, 40, 40]);
    expect(drawn('stashes')).toBe(1);
    expect(all('[data-ref-tile]').every((tile) => tile.classList.contains('overflow-y-auto'))).toBe(true);
    // All tags are not drawn yet: what the core did not list is said under the last one.
    expect(document.body.textContent).not.toContain('More tags are not listed');
  });

  it('draw the row the keys go to, and what the filter leaves from its first rows again', async () => {
    await many();
    const list = $('[data-git-refs] [role="listbox"]');
    list.focus();
    await press('End');
    expect(drawn('tags')).toBe(401);
    const at = list.getAttribute('aria-activedescendant') ?? '';
    expect(document.getElementById(at)?.dataset.refRow).toBe('tag v0.3.399');
    expect(document.body.textContent).toContain('More tags are not listed');
    const field = $('[data-git-refs] input') as HTMLInputElement;
    // 111 tags have it, the one the keys were at not.
    field.value = 'v0.3.1';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(drawn('tags')).toBe(40);
  });
});

describe('a card of files', () => {
  const capped = (group: string) =>
    document.querySelector(`[data-git-files="${group}"] [data-git-capped]`) !== null;

  it('scrolls on its own while another card stands under it', async () => {
    const repo = await atlas();
    show(WorkingPane, { projectId: ATLAS, repo, where: 'tab' });
    await settle();
    expect([capped('Changes'), capped('Staged')]).toEqual([true, false]);
    await cleanup();
    show(FileList, {
      label: 'Files',
      entries: [change('src/a.rs')],
      selected: () => false,
      onopen: () => {},
    });
    await settle();
    expect(capped('Files')).toBe(false);
  });
});
