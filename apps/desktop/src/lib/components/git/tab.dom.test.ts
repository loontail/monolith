// Parts of the Git tab in a DOM (docs/design/redesign/git.md 5.4, quality.md 1.3): Esc in its fields leaves
// for a defined place, never for the page.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, press, settle, show } from '../ui/dom';
import RefsOf from './RefsColumn.svelte';
import PaneOf from './WorkingPane.svelte';

type View = Component<Record<string, unknown>>;
const RefsColumn = RefsOf as unknown as View;
const WorkingPane = PaneOf as unknown as View;

let repo: RepoState;

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.refresh();
});
afterEach(cleanup);

describe('Esc', () => {
  it('leaves the message for the row of the files Tab comes back to', async () => {
    show(WorkingPane, { projectId: ATLAS, repo, where: 'tab' });
    await settle();
    const rows = all('[data-file-row] button');
    expect(rows.length).toBeGreaterThan(1);
    $('[data-git-message]').focus();
    await press('Escape');
    expect(document.activeElement).toBe(rows[0]);
  });

  it('clears the refs’ filter, then goes back to the list', async () => {
    await repo.needRefs();
    show(RefsColumn, { projectId: ATLAS, repo });
    await settle();
    const field = $('[data-git-refs] input') as HTMLInputElement;
    field.value = 'mai';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
    await press('Escape');
    expect([field.value, document.activeElement]).toEqual(['', field]);
    await press('Escape');
    expect(document.activeElement?.getAttribute('role')).toBe('listbox');
  });
});
